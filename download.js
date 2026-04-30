#!/usr/bin/env node
const { TosClient } = require('@volcengine/tos-sdk');
const fs = require('fs');
const path = require('path');
const { loadConfig, maskCredential, getBucketCredentials } = require('./config');
const { formatSize, parseTosPath, extractDirName, extractTimestampId, parseDownloadItem, readDownloadList } = require('./utils');

const config = loadConfig();
const DEFAULT_BUCKET = config.bucket;
const NAS_BASE_PATH = config.nasBasePath;

const clientCache = {};

function getClient(bucket) {
  if (clientCache[bucket]) return clientCache[bucket];
  
  const creds = getBucketCredentials(bucket);
  const client = new TosClient({
    accessKeyId: creds.ak,
    accessKeySecret: creds.sk,
    region: creds.region,
    endpoint: creds.endpoint,
    secure: true,
    enableVerifySSL: false,
    timeout: 60000,
    maxRetries: 3
  });
  clientCache[bucket] = client;
  return client;
}

// 下载配置 - 多线程不限速
const MAX_CONCURRENT = 10;      // 文件下载并发数（单个目录内的并发）
const DIR_CONCURRENT = 3;       // 目录下载并发数（同时下载多少个目录）
const TIMEOUT = 300000;         // 超时时间 5 分钟
const RETRY_DELAY = 1000;       // 重试延迟 (ms)



async function getAllFiles(prefix, bucket) {
  const client = getClient(bucket || DEFAULT_BUCKET);
  const allFiles = [];
  let marker = '';

  do {
    const res = await client.listObjects({
      bucket: bucket || DEFAULT_BUCKET,
      prefix: prefix,
      maxKeys: 1000,
      marker: marker
    });

    const contents = res.Contents || res.data?.Contents || [];
    contents.forEach(obj => {
      if (obj.Size > 0) {
        const etag = (obj.ETag || '').replace(/^"/, '').replace(/"$/, '');
        allFiles.push({ key: obj.Key, size: obj.Size, etag: etag });
      }
    });

    marker = res.NextMarker || res.data?.NextMarker || '';
  } while (marker);

  return allFiles;
}

// 计算本地文件的 MD5（快速校验）
function getLocalFileMD5(filePath) {
  const crypto = require('crypto');
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('md5');
    const stream = fs.createReadStream(filePath);
    stream.on('data', data => hash.update(data));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

// 检查本地文件是否需要更新（比对大小和 ETag）
async function needsDownload(file, savePath) {
  if (!fs.existsSync(savePath)) {
    return { needDownload: true, reason: '不存在' };
  }

  const localStat = fs.statSync(savePath);
  const localSize = localStat.size;

  if (localSize !== file.size) {
    return { needDownload: true, reason: '大小不同' };
  }

  if (file.etag) {
    if (file.etag.includes('-')) {
      return { needDownload: false, reason: '已存在' };
    }

    try {
      const localMD5 = await getLocalFileMD5(savePath);
      if (localMD5.toLowerCase() === file.etag.toLowerCase()) {
        return { needDownload: false, reason: '已存在' };
      } else {
        return { needDownload: true, reason: 'MD5 不同' };
      }
    } catch (e) {
      return { needDownload: true, reason: '校验失败' };
    }
  }

  return { needDownload: false, reason: '已存在' };
}

function getErrorMessage(error) {
  const code = error?.code;
  const message = error?.message || 'Unknown error';
  
  if (code === 'ECONNRESET') {
    return { message: 'Connection reset by server', suggestion: 'Network instability - will retry automatically' };
  }
  if (code === 'ETIMEDOUT' || message.includes('timeout')) {
    return { message: 'Connection timeout', suggestion: 'Server not responding - will retry with longer delay' };
  }
  if (code === 'ENOENT') {
    return { message: 'File not found in TOS', suggestion: 'Check if the TOS path is correct' };
  }
  if (code === 'EACCES') {
    return { message: 'Permission denied', suggestion: 'Check file permissions or disk space' };
  }
  if (code === 'ENOSPC') {
    return { message: 'No space left on device', suggestion: 'Free up disk space and retry' };
  }
  if (message.includes('AccessDenied')) {
    return { message: 'TOS access denied', suggestion: 'Check AK/SK credentials and bucket permissions' };
  }
  if (message.includes('NoSuchBucket')) {
    return { message: 'Bucket not found', suggestion: 'Verify bucket name and region configuration' };
  }
  if (message.includes('NoSuchKey')) {
    return { message: 'Object not found', suggestion: 'File may have been deleted from TOS' };
  }
  
  return { message, suggestion: null };
}

async function downloadFile(key, savePath, bucket) {
  const client = getClient(bucket || DEFAULT_BUCKET);
  const dir = path.dirname(savePath);
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      return { 
        success: false, 
        key, 
        error: `Cannot create directory: ${e.message}`,
        suggestion: 'Check disk permissions and available space'
      };
    }
  }

  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await client.getObjectToFile({
        bucket: bucket || DEFAULT_BUCKET,
        key: key,
        filePath: savePath
      });
      return { success: true, key };
    } catch (e) {
      lastError = e;
      const errorInfo = getErrorMessage(e);
      
      if (e.code === 'ECONNRESET' || e.code === 'ETIMEDOUT' ||
          e.message.includes('timeout') || e.message.includes('Connect timeout')) {
        if (attempt < 3) {
          console.log(`\n  ⚠ ${errorInfo.message} - 重试 ${attempt}/3: ${key}`);
          if (errorInfo.suggestion) {
            console.log(`    💡 ${errorInfo.suggestion}`);
          }
          await new Promise(r => setTimeout(r, RETRY_DELAY * attempt));
          continue;
        }
      } else {
        console.log(`\n  ✗ ${errorInfo.message}: ${key}`);
        if (errorInfo.suggestion) {
          console.log(`    💡 ${errorInfo.suggestion}`);
        }
        break;
      }
    }
  }

  const errorInfo = getErrorMessage(lastError);
  return { 
    success: false, 
    key, 
    error: errorInfo.message,
    suggestion: errorInfo.suggestion
  };
}

async function batchDownload(files, outputDir, prefix, dirName, detectSubDirs = false, bucket) {
  if (detectSubDirs) {
    const subDirs = await getSubDirectories(prefix, bucket);
    if (subDirs.length > 0) {
      console.log(`\n${'═'.repeat(80)}`);
      console.log(`检测到 ${subDirs.length} 个子目录，开始并行下载...`);
      console.log('─'.repeat(80));
      for (const subDir of subDirs) {
        console.log(`  - ${subDir}`);
      }
      console.log('─'.repeat(80));

      return downloadMultipleDirectories(subDirs, outputDir, prefix, bucket);
    }
  }

  const total = files.length;
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  let completedBytes = 0;
  let completedFiles = 0;
  let failed = 0;
  let skipped = 0;
  let lastProgressTime = Date.now();
  let startTime = Date.now();
  let lastSpeedLog = [];

  console.log(`\n${'═'.repeat(80)}`);
  console.log(`📁 目录：${prefix}`);
  console.log(`📂 目标：${outputDir}`);
  console.log(`📊 文件数：${total} | 总大小：${formatSize(totalBytes)}`);
  console.log(`🚀 并发数：${MAX_CONCURRENT} 线程`);
  console.log('─'.repeat(80));

  // 先检查哪些文件需要下载
  console.log('正在检查本地文件...');
  const downloadQueue = [];
  for (const file of files) {
    const relativePath = file.key.replace(prefix, '').replace(/^\//, '');
    const savePath = path.join(outputDir, relativePath);
    const checkResult = await needsDownload(file, savePath);
    if (checkResult.needDownload) {
      downloadQueue.push({ ...file, savePath, relativePath, reason: checkResult.reason });
    } else {
      skipped++;
    }
  }

  const needDownload = downloadQueue.length;
  console.log(`需要下载：${needDownload} 个 | 跳过：${skipped} 个`);

  if (needDownload === 0) {
    console.log('所有文件已存在，无需下载');
    return { success: true, completed: 0, failed: 0, total, skipped };
  }

  console.log('─'.repeat(80));

  const formatETA = (ms) => {
    const seconds = Math.floor(ms / 1000);
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${minutes}m ${secs}s`;
  };

  const calculateSpeed = (bytes, timeMs) => {
    if (bytes === 0 || timeMs <= 0) return '---';
    return formatSize((bytes / timeMs * 1000));
  };

  const progressBar = (current, total, bytes, totalBytes) => {
    const percent = totalBytes > 0 ? ((bytes / totalBytes) * 100).toFixed(1) : 0;
    const barWidth = 50;
    const filled = Math.round((barWidth * percent) / 100);
    const empty = barWidth - filled;
    
    const now = Date.now();
    const elapsed = now - startTime;
    const speed = calculateSpeed(bytes, now - lastProgressTime);
    
    // Calculate ETA
    const remainingBytes = totalBytes - bytes;
    const bytesPerMs = bytes > 0 && elapsed > 0 ? (bytes / elapsed) : 0;
    const eta = bytesPerMs > 0 ? formatETA(remainingBytes / bytesPerMs) : '--';
    
    lastSpeedLog.push(speed);
    if (lastSpeedLog.length > 5) lastSpeedLog.shift();
    const avgSpeed = lastSpeedLog.length > 0 ? 
      formatSize(lastSpeedLog.reduce((a, b) => {
        const numA = parseFloat(a) || 0;
        const numB = parseFloat(b) || 0;
        return numA + numB;
      }, 0) / lastSpeedLog.length * 1024 * 1024) + '/s' : '---';
    
    return `[${'█'.repeat(filled)}${'░'.repeat(empty)}] ${current}/${total} (${percent}%) | ${speed}/s | ETA: ${eta}`;
  };

  // 并发下载
  const queue = [...downloadQueue];
  const workers = [];
  const totalDownloadBytes = downloadQueue.reduce((sum, f) => sum + f.size, 0);

  const downloadNext = async () => {
    if (queue.length === 0) return null;
    const file = queue.shift();
    const result = await downloadFile(file.key, file.savePath, bucket);

    if (result.success) {
      completedBytes += file.size;
      completedFiles++;

      const now = Date.now();
      if (now - lastProgressTime > 200) {
        const bar = progressBar(completedFiles, needDownload, completedBytes, totalDownloadBytes);
        process.stdout.write(`\r${bar}`);
        lastProgressTime = now;
      }
    } else {
      failed++;
      completedFiles++;
      console.log(`\n✗ ${file.relativePath}: ${result.error}`);
      if (result.suggestion) {
        console.log(`  💡 ${result.suggestion}`);
      }
    }

    return result;
  };

  // 启动并发 workers
  const promises = [];
  for (let i = 0; i < Math.min(MAX_CONCURRENT, queue.length); i++) {
    const runWorker = async () => {
      const results = [];
      while (queue.length > 0) {
        const result = await downloadNext();
        if (result) results.push(result);
      }
      return results;
    };
    workers.push(runWorker());
  }

  const allResults = await Promise.all(workers);
  const results = allResults.flat();

  console.log(`\n${'─'.repeat(80)}`);
  const successCount = completedFiles - failed;
  console.log(`下载完成！成功：${successCount}/${needDownload}, 失败：${failed}, 跳过：${skipped}`);
  console.log(`保存位置：${outputDir}`);

  return { success: failed === 0, completed: successCount, failed, total, skipped };
}



// 在 NAS 中查找车型目录（大小写不敏感）
function findVehicleModelInNAS(vehicleModel) {
  if (!fs.existsSync(NAS_BASE_PATH)) {
    console.log(`  ⚠ NAS 路径不存在：${NAS_BASE_PATH}`);
    return null;
  }

  const vehicleLower = vehicleModel.toLowerCase();

  try {
    const entries = fs.readdirSync(NAS_BASE_PATH, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.toLowerCase() === vehicleLower) {
        return path.join(NAS_BASE_PATH, entry.name);
      }
    }
  } catch (e) {
    console.error(`  读取 NAS 目录失败：${e.message}`);
    return null;
  }

  return null;
}



// 在 NAS 目录中查找匹配的数据
function findDataInNAS(nasVehiclePath, timestampId) {
  if (!nasVehiclePath || !fs.existsSync(nasVehiclePath)) {
    return null;
  }

  const timestampLower = timestampId.toLowerCase();

  try {
    const entries = fs.readdirSync(nasVehiclePath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.toLowerCase().includes(timestampLower)) {
        return path.join(nasVehiclePath, entry.name);
      }
    }
  } catch (e) {
    console.error(`  读取 NAS 车型目录失败：${e.message}`);
    return null;
  }

  return null;
}

// 获取 NAS 目录中所有文件的相对路径和大小
function getFilesInNAS(nasDataPath, tosPrefix) {
  const files = [];

  if (!nasDataPath || !fs.existsSync(nasDataPath)) {
    return files;
  }

  function walkDir(dir, relativeBase = '') {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        const relativePath = path.join(relativeBase, entry.name);

        if (entry.isDirectory()) {
          walkDir(fullPath, relativePath);
        } else if (entry.isFile()) {
          const stat = fs.statSync(fullPath);
          files.push({
            nasPath: fullPath,
            relativePath: relativePath,
            size: stat.size
          });
        }
      }
    } catch (e) {
      console.error(`    读取目录失败 ${dir}: ${e.message}`);
    }
  }

  walkDir(nasDataPath);
  return files;
}

// 在目标目录下递归查找同名目录
function findExistingDirInOutputDir(baseOutputDir, dirName) {
  if (!fs.existsSync(baseOutputDir) || !dirName) {
    return null;
  }

  const dirNameLower = dirName.toLowerCase();
  const foundPaths = [];

  function walkDir(currentPath) {
    try {
      const entries = fs.readdirSync(currentPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (entry.name.toLowerCase() === dirNameLower) {
            foundPaths.push(path.join(currentPath, entry.name));
          }
          walkDir(path.join(currentPath, entry.name));
        }
      }
    } catch (e) {
      // 忽略无权限访问的目录
    }
  }

  walkDir(baseOutputDir);
  return foundPaths.length > 0 ? foundPaths[0] : null;
}

// 获取本地目录中所有文件的相对路径和大小
function getLocalFilesWithSize(dir, baseDir = dir) {
  const files = [];

  if (!fs.existsSync(dir)) {
    return files;
  }

  function walkDir(currentPath) {
    try {
      const entries = fs.readdirSync(currentPath, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(currentPath, entry.name);
        if (entry.isDirectory()) {
          walkDir(fullPath);
        } else if (entry.isFile()) {
          const relativePath = path.relative(baseDir, fullPath);
          const stat = fs.statSync(fullPath);
          files.push({
            path: fullPath,
            relativePath: relativePath,
            size: stat.size
          });
        }
      }
    } catch (e) {
      // 忽略错误
    }
  }

  walkDir(dir);
  return files;
}

// 复制文件（支持进度显示）
async function copyFileWithProgress(src, dst, onProgress) {
  return new Promise((resolve, reject) => {
    const srcStream = fs.createReadStream(src);
    const dstStream = fs.createWriteStream(dst);
    let copiedBytes = 0;

    srcStream.on('data', (chunk) => {
      copiedBytes += chunk.length;
      if (onProgress) onProgress(copiedBytes);
    });

    srcStream.pipe(dstStream);

    dstStream.on('finish', () => resolve({ success: true, src, dst }));
    dstStream.on('error', reject);
    srcStream.on('error', reject);
  });
}

// 从 NAS 复制文件到目标目录
async function copyFromNAS(nasFiles, outputDir, tosPrefix, onProgressUpdate) {
  const total = nasFiles.length;
  let completed = 0;
  let failed = 0;
  let copiedBytes = 0;

  console.log(`\n  正在从 NAS 复制 ${total} 个文件...`);

  for (const file of nasFiles) {
    const dstPath = path.join(outputDir, file.relativePath);
    const dstDir = path.dirname(dstPath);

    try {
      if (!fs.existsSync(dstDir)) {
        fs.mkdirSync(dstDir, { recursive: true });
      }

      await copyFileWithProgress(file.nasPath, dstPath, (bytes) => {
        if (onProgressUpdate) onProgressUpdate(bytes, file.size);
      });

      completed++;
    } catch (e) {
      failed++;
      console.log(`    ✗ 复制失败 ${file.relativePath}: ${e.message}`);
    }
  }

  return { completed, failed, total };
}

async function downloadMultipleDirectories(subDirs, outputDir, parentPrefix, bucket) {
  const totalDirs = subDirs.length;
  let totalSuccess = 0;
  let totalFailed = 0;
  let totalFiles = 0;

  console.log(`\n开始并行下载 ${totalDirs} 个子目录（并发数：${DIR_CONCURRENT}）`);

  async function processSubDir(subDir, index) {
    const subDirName = subDir.replace(parentPrefix, '').replace(/^\//, '');
    const subOutputDir = path.join(outputDir, subDirName);
    const subPrefix = subDir;

    console.log(`\n[${index + 1}/${totalDirs}] 处理子目录：${subDir}`);
    console.log(`  目标路径：${subOutputDir}`);

    try {
      const subFiles = await getAllFiles(subPrefix + '/', bucket);

      if (subFiles.length === 0) {
        console.log(`  [${index + 1}] ⚠ 子目录为空`);
        return { success: true, completed: 0, failed: 0, total: 0, path: subDir };
      }

      console.log(`  [${index + 1}] 找到 ${subFiles.length} 个文件 (${formatSize(subFiles.reduce((s, f) => s + f.size, 0))})`);

      const result = await batchDownloadWithIndex(subFiles, subOutputDir, subPrefix, subDirName, index + 1, bucket);

      if (result.success) {
        totalSuccess++;
      } else {
        totalFailed++;
      }
      totalFiles += result.total || 0;

      return { path: subDir, ...result };
    } catch (e) {
      console.error(`  [${index + 1}] ✗ 错误：${e.message}`);
      totalFailed++;
      return { path: subDir, success: false, error: e.message };
    }
  }

  // 并发下载所有子目录
  const queue = [...subDirs];
  const dirResults = [];
  let dirIndex = 0;

  const processNext = async () => {
    while (queue.length > 0) {
      const subDir = queue.shift();
      const result = await processSubDir(subDir, dirIndex++);
      dirResults.push(result);
    }
  };

  // 启动 DIR_CONCURRENT 个并发任务
  const workers = [];
  for (let i = 0; i < Math.min(DIR_CONCURRENT, subDirs.length); i++) {
    workers.push(processNext());
  }
  await Promise.all(workers);

  // 汇总结果
  console.log('\n' + '═'.repeat(80));
  console.log('子目录下载汇总');
  console.log('═'.repeat(80));
  console.log(`总子目录数：${totalDirs}`);
  console.log(`成功：${totalSuccess} | 失败：${totalFailed}`);
  console.log(`总文件数：${totalFiles}`);
  console.log('═'.repeat(80));

  return {
    success: totalFailed === 0,
    completed: totalSuccess,
    failed: totalFailed,
    total: totalFiles,
    isSubDirDownload: true
  };
}

// 带索引标识的下载函数（用于区分不同子目录的进度）
async function batchDownloadWithIndex(files, outputDir, prefix, dirName, index, bucket) {
  const total = files.length;
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  let completedBytes = 0;
  let completedFiles = 0;
  let failed = 0;
  let skipped = 0;
  let lastProgressTime = Date.now();

  console.log(`\n${'═'.repeat(80)}`);
  console.log(`[${index}] 目录：${prefix}`);
  console.log(`[${index}] 目标：${outputDir}`);
  console.log(`[${index}] 文件数：${total} | 总大小：${formatSize(totalBytes)}`);
  console.log(`${'─'.repeat(80)}`);

  // 先检查哪些文件需要下载
  console.log(`[${index}] 正在检查本地文件...`);
  const downloadQueue = [];
  for (const file of files) {
    const relativePath = file.key.replace(prefix, '').replace(/^\//, '');
    const savePath = path.join(outputDir, relativePath);
    const checkResult = await needsDownload(file, savePath);
    if (checkResult.needDownload) {
      downloadQueue.push({ ...file, savePath, relativePath, reason: checkResult.reason });
    } else {
      skipped++;
    }
  }

  const needDownload = downloadQueue.length;
  console.log(`[${index}] 需要下载：${needDownload} 个 | 跳过：${skipped} 个`);

  if (needDownload === 0) {
    console.log(`[${index}] 所有文件已存在，无需下载`);
    return { success: true, completed: 0, failed: 0, total, skipped };
  }

  console.log(`${'─'.repeat(80)}`);

  // 并发下载
  const queue = [...downloadQueue];
  const totalDownloadBytes = downloadQueue.reduce((sum, f) => sum + f.size, 0);

  const downloadNext = async () => {
    if (queue.length === 0) return null;
    const file = queue.shift();
    const result = await downloadFile(file.key, file.savePath, bucket);

    if (result.success) {
      completedBytes += file.size;
      completedFiles++;

      const now = Date.now();
      if (now - lastProgressTime > 500) {
        const percent = totalBytes > 0 ? ((completedBytes / totalDownloadBytes) * 100).toFixed(1) : 0;
        const speed = formatSize((completedBytes / (now - lastProgressTime) * 1000));
        console.log(`  [${index}] 进度：${completedFiles}/${needDownload} (${percent}%) | ${speed}/s`);
        lastProgressTime = now;
      }
    } else {
      failed++;
      completedFiles++;
      console.log(`  [${index}] ✗ ${file.relativePath}: ${result.error}`);
    }

    return result;
  };

  // 启动并发 workers
  const workers = [];
  for (let i = 0; i < Math.min(MAX_CONCURRENT, queue.length); i++) {
    const runWorker = async () => {
      const results = [];
      while (queue.length > 0) {
        const result = await downloadNext();
        if (result) results.push(result);
      }
      return results;
    };
    workers.push(runWorker());
  }

  await Promise.all(workers);

  console.log(`${'─'.repeat(80)}`);
  const successCount = completedFiles - failed;
  console.log(`[${index}] 下载完成！成功：${successCount}/${needDownload}, 失败：${failed}, 跳过：${skipped}`);

  return { success: failed === 0, completed: successCount, failed, total, skipped };
}



async function getSubDirectories(prefix, bucket) {
  const client = getClient(bucket || DEFAULT_BUCKET);
  const subDirs = new Set();

  try {
    const prefixWithSlash = prefix.endsWith('/') ? prefix : prefix + '/';

    const res = await client.listObjects({
      bucket: bucket || DEFAULT_BUCKET,
      prefix: prefixWithSlash,
      maxKeys: 1000,
      delimiter: '/'
    });

    const contents = res.CommonPrefixes || res.data?.CommonPrefixes || [];

    contents.forEach(obj => {
      const subDir = (obj.Prefix || obj.prefix || '').replace(/\/$/, '');
      if (subDir && subDir !== prefix) {
        subDirs.add(subDir);
      }
    });

    if (subDirs.size === 0) {
      const allContents = res.Contents || res.data?.Contents || [];
      const prefixParts = prefix.split('/').filter(p => p);
      const prefixDepth = prefixParts.length;

      for (const obj of allContents) {
        if (obj.Size > 0) {
          const keyParts = obj.Key.split('/').filter(p => p);
          const keyDepth = keyParts.length;
          if (keyDepth > prefixDepth + 1) {
            const subDir = keyParts.slice(0, prefixDepth + 1).join('/');
            if (subDir) {
              subDirs.add(subDir);
            }
          }
        }
      }
    }

    if (subDirs.size === 0 && (res.IsTruncated || res.data?.IsTruncated)) {
      const nextMarker = res.NextMarker || res.data?.NextMarker || '';
      if (nextMarker) {
        const res2 = await client.listObjects({
          bucket: bucket || DEFAULT_BUCKET,
          prefix: prefixWithSlash,
          maxKeys: 100,
          marker: nextMarker
        });
        const moreContents = res2.Contents || res2.data?.Contents || [];
        const prefixParts = prefix.split('/').filter(p => p);
        const prefixDepth = prefixParts.length;

        for (const obj of moreContents) {
          if (obj.Size > 0) {
            const keyParts = obj.Key.split('/').filter(p => p);
            const keyDepth = keyParts.length;
            if (keyDepth > prefixDepth + 1) {
              const subDir = keyParts.slice(0, prefixDepth + 1).join('/');
              if (subDir) {
                subDirs.add(subDir);
                if (subDirs.size >= 20) break;
              }
            }
          }
        }
      }
    }
  } catch (e) {
    console.error(`获取子目录失败：${e.message}`);
  }

  return Array.from(subDirs);
}

// 批量下载多个目录（支持多目录并行）
async function batchDownloadAll(downloadList, baseOutputDir) {
  console.log('═'.repeat(80));
  console.log('TOS 批量下载工具 - 多线程不限速 (支持 NAS 查找 + 多目录并发)');
  console.log('═'.repeat(80));
  console.log(`NAS 路径：${NAS_BASE_PATH}`);
  console.log(`基础输出目录：${baseOutputDir}`);
  console.log(`待下载目录数：${downloadList.length}`);
  console.log(`目录并发数：${DIR_CONCURRENT} | 文件并发数：${MAX_CONCURRENT}`);
  console.log('═'.repeat(80));

  const results = [];
  let totalSuccess = 0;
  let totalFailed = 0;
  let totalFiles = 0;
  let totalFromNAS = 0;

  async function processDirectory(index, item) {
    const tosPath = item.tosPath;
    const vehicleModel = item.vehicleModel;

    if (!tosPath) {
      console.log(`\n[${index + 1}/${downloadList.length}] 跳过无效项`);
      return { path: 'unknown', success: false, reason: 'invalid' };
    }

    const { bucket, key: prefix } = parseTosPath(tosPath);
    const dirName = extractDirName(tosPath);
    const outputDir = path.join(baseOutputDir, dirName);

    console.log(`\n[${index + 1}/${downloadList.length}] 处理：${tosPath}`);
    if (vehicleModel) {
      console.log(`  车型：${vehicleModel}`);
    }
    console.log(`  目录名：${dirName}`);
    console.log(`  目标路径：${outputDir}`);

    let nasSource = null;

    // 如果有车型信息且不是 '0'，先尝试从 NAS 查找
    if (vehicleModel && vehicleModel !== '0') {
      console.log(`  正在 NAS 中查找...`);

      // 1. 查找车型目录
      const nasVehiclePath = findVehicleModelInNAS(vehicleModel);
      if (nasVehiclePath) {
        console.log(`  ✓ 找到车型目录：${nasVehiclePath}`);

        // 2. 提取时间戳标识
        const timestampId = extractTimestampId(tosPath);
        console.log(`  时间戳标识：${timestampId}`);

        // 3. 查找对应数据
        const nasDataPath = findDataInNAS(nasVehiclePath, timestampId);
        if (nasDataPath) {
          console.log(`  ✓ 找到数据目录：${nasDataPath}`);
          nasSource = nasDataPath;
        } else {
          console.log(`  ⚠ 未在 NAS 中找到对应数据`);
        }
      } else {
        console.log(`  ⚠ 未在 NAS 中找到车型目录：${vehicleModel}`);
      }
    }

    try {
      const existingDir = findExistingDirInOutputDir(baseOutputDir, dirName);
      if (existingDir && existingDir !== outputDir) {
        console.log(`  ✓ 在目标目录下找到已存在的数据：${existingDir}`);

        const tosFiles = await getAllFiles(prefix, bucket);

        if (tosFiles.length === 0) {
          console.log(`  ⚠ TOS 目录为空或不存在`);
          return { path: tosPath, success: false, reason: 'empty' };
        }

        // 获取已存在目录的文件列表
        const existingFiles = getLocalFilesWithSize(existingDir);

        // 构建文件大小映射（用于快速查找）
        const existingSizeMap = new Map();
        for (const file of existingFiles) {
          existingSizeMap.set(file.relativePath, file.size);
        }

        // 检查文件是否完全一致
        let matchedCount = 0;
        let mismatchedFiles = [];

        for (const tosFile of tosFiles) {
          const relativePath = tosFile.key.replace(prefix, '').replace(/^\//, '');
          const existingSize = existingSizeMap.get(relativePath);

          if (existingSize !== undefined && existingSize === tosFile.size) {
            matchedCount++;
          } else {
            mismatchedFiles.push({
              ...tosFile,
              relativePath,
              reason: existingSize === undefined ? '缺失' : '大小不同'
            });
          }
        }

        const totalTosFiles = tosFiles.length;
        const totalExistingFiles = existingFiles.length;

        console.log(`  TOS 文件数：${totalTosFiles} | 已存在文件数：${totalExistingFiles} | 匹配：${matchedCount}`);

        if (matchedCount === totalTosFiles && totalTosFiles === totalExistingFiles) {
          console.log(`  ✓ 文件完全一致，跳过下载`);
          return { path: tosPath, success: true, skipped: matchedCount, total: totalTosFiles, fromExisting: true };
        }

        if (mismatchedFiles.length > 0) {
          console.log(`  需要下载：${mismatchedFiles.length} 个文件`);

          // 只下载不一致的文件
          const downloadQueue = mismatchedFiles.map(f => ({
            ...f,
            savePath: path.join(outputDir, f.relativePath)
          }));

          // 创建目标目录
          if (!fs.existsSync(outputDir)) {
            fs.mkdirSync(outputDir, { recursive: true });
          }

          let downloaded = 0;
          let failed = 0;
          for (const file of downloadQueue) {
            const dir = path.dirname(file.savePath);
            if (!fs.existsSync(dir)) {
              fs.mkdirSync(dir, { recursive: true });
            }

    const result = await downloadFile(file.key, file.savePath, bucket);
            if (result.success) {
              downloaded++;
            } else {
              failed++;
              console.log(`    ✗ 下载失败 ${file.relativePath}: ${result.error}`);
            }
          }

          console.log(`  补充下载完成！成功：${downloaded}, 失败：${failed}, 已存在：${matchedCount}`);
          return {
            path: tosPath,
            success: failed === 0,
            completed: downloaded,
            failed,
            total: totalTosFiles,
            skipped: matchedCount,
            fromExisting: true
          };
        }
      }

      console.log('  正在获取 TOS 文件列表...');

      const subDirs = await getSubDirectories(prefix, bucket);
      if (subDirs.length > 0) {
        console.log(`  ✓ 检测到 ${subDirs.length} 个子目录`);
        const subDirOutput = path.join(baseOutputDir, dirName);
        const result = await downloadMultipleDirectories(subDirs, subDirOutput, prefix, bucket);
        return { path: tosPath, ...result };
      }

      const tosFiles = await getAllFiles(prefix, bucket);

      if (tosFiles.length === 0) {
        console.log(`  ⚠ TOS 目录为空或不存在`);
        return { path: tosPath, success: false, reason: 'empty' };
      }

      console.log(`  TOS 找到 ${tosFiles.length} 个文件 (${formatSize(tosFiles.reduce((s, f) => s + f.size, 0))})`);

      let result;
      if (nasSource) {
        // 从 NAS 复制
        console.log(`  正在从 NAS 复制...`);
        const nasFiles = getFilesInNAS(nasSource, prefix);

        if (nasFiles.length === 0) {
          console.log(`  ⚠ NAS 目录为空，转从 TOS 下载`);
          result = await batchDownload(tosFiles, outputDir, prefix, dirName, false, bucket);
        } else {
          console.log(`  NAS 找到 ${nasFiles.length} 个文件 (${formatSize(nasFiles.reduce((s, f) => s + f.size, 0))})`);

          // 检查本地已存在文件
          let needCopy = [];
          let skipped = 0;
          for (const nasFile of nasFiles) {
            const dstPath = path.join(outputDir, nasFile.relativePath);
            if (!fs.existsSync(dstPath) || fs.statSync(dstPath).size !== nasFile.size) {
              needCopy.push(nasFile);
            } else {
              skipped++;
            }
          }

          console.log(`  需要复制：${needCopy.length} 个 | 跳过：${skipped} 个`);

          if (needCopy.length === 0) {
            console.log('  所有文件已存在，无需复制');
            result = { success: true, completed: 0, failed: 0, total: nasFiles.length, skipped };
          } else {
            // 执行复制
            let completedBytes = 0;
            let lastProgressTime = Date.now();
            const totalBytes = needCopy.reduce((s, f) => s + f.size, 0);

            let copied = 0;
            let failed = 0;
            for (const file of needCopy) {
              const dstPath = path.join(outputDir, file.relativePath);
              const dstDir = path.dirname(dstPath);

              try {
                if (!fs.existsSync(dstDir)) {
                  fs.mkdirSync(dstDir, { recursive: true });
                }
                fs.copyFileSync(file.nasPath, dstPath);
                copied++;
                completedBytes += file.size;
                const percent = ((completedBytes / totalBytes) * 100).toFixed(1);
                process.stdout.write(`\r  [NAS 复制] ${percent}%`);
              } catch (e) {
                failed++;
                console.log(`\n    ✗ 复制失败 ${file.relativePath}: ${e.message}`);
              }
            }

            console.log(`\n  复制完成！成功：${copied}/${needCopy.length}, 失败：${failed}, 跳过：${skipped}`);
            result = { success: failed === 0, completed: copied, failed, total: nasFiles.length, skipped, fromNAS: true };
            totalFromNAS++;
          }
        }
      } else {
        // 从 TOS 下载
        result = await batchDownload(tosFiles, outputDir, prefix, dirName, false, bucket);
      }

      return { path: tosPath, ...result };
    } catch (e) {
      console.error(`  ✗ 错误：${e.message}`);
      return { path: tosPath, success: false, error: e.message };
    }
  }

  // 使用并发池处理多个目录
  const queue = [...downloadList];
  const dirResults = [];
  let dirIndex = 0;

  const processNext = async () => {
    while (queue.length > 0) {
      const line = queue.shift();
      const item = parseDownloadItem(line);
      const result = await processDirectory(dirIndex++, item);
      dirResults.push(result);
    }
  };

  // 启动 DIR_CONCURRENT 个并发任务
  const workers = [];
  for (let i = 0; i < Math.min(DIR_CONCURRENT, downloadList.length); i++) {
    workers.push(processNext());
  }
  await Promise.all(workers);

  // 统计结果
  for (const result of dirResults) {
    results.push(result);
    totalFiles += result.total || 0;
    if (result.success) {
      totalSuccess++;
    } else {
      totalFailed++;
    }
  }

  // 汇总报告
  console.log('\n' + '═'.repeat(80));
  console.log('下载汇总报告');
  console.log('═'.repeat(80));
  console.log(`总目录数：${downloadList.length}`);
  console.log(`成功：${totalSuccess} | 失败：${totalFailed}`);
  console.log(`从 NAS 复制：${totalFromNAS} 个 | 从 TOS 下载：${downloadList.length - totalFromNAS} 个`);
  console.log(`总文件数：${totalFiles}`);
  console.log('═'.repeat(80));

  return results;
}

// 主程序 - 简化命令行参数
(async () => {
  const arg1 = process.argv[2];
  const arg2 = process.argv[3];

  if (!arg1 || arg1 === 'help' || arg1 === '-h' || arg1 === '--help') {
    console.log(`
TOS 批量下载工具 - 多线程不限速 (支持 NAS 查找)
────────────────────────────────────────────────────────────

用法:
  node download.js <tos_path> <output_dir>
      下载单个 TOS 目录到指定位置

  node download.js <download_list> <output_dir>
      从列表文件读取多个 TOS 路径，批量下载
      (当 arg1 是文件时自动识别为列表模式)

  node download.js
      显示此帮助信息

参数说明:
  tos_path       - TOS 路径，格式：tos://your-bucket/path/to/dir/
  download_list  - 下载列表文件，每行一个 TOS 路径
  output_dir     - 本地存储目录

download_list.txt 格式:
  # 注释行
  tos://your-bucket/path/to/dir1/|vehicle-model-1
  tos://your-bucket/path/to/dir2/

  - 带车型信息：tos://...|vehicle-model
    会先在 NAS 查找对应目录
    找到后在其中搜索对应时间戳的数据

示例:
  # 下载单个目录
  node download.js tos://your-bucket/path/to/dir/ /path/to/output

  # 批量下载 (从 download_list.txt 读取)
  node download.js download_list.txt /path/to/output

  # 添加 TOS 路径到下载列表
  node add.js tos://your-bucket/path/to/dir/ vehicle-model

特性:
  - 多线程并发下载 (默认 10 线程/目录)
  - 多目录并行下载 (默认 3 个目录同时下载)
  - 子目录自动检测：一级目录下有子文件夹时，自动并行下载每个子目录
  - 断点续传：自动检查已下载文件，跳过相同文件
  - NAS 查找：优先从 NAS 复制，没有则从 TOS 下载
  - 文件校验：通过文件大小和 MD5 比对确认一致性
  - 自动重试：网络错误自动重试 3 次

配置:
  MAX_CONCURRENT = ${MAX_CONCURRENT}  // 文件并发数 (每个目录)
  DIR_CONCURRENT = ${DIR_CONCURRENT}  // 目录并发数 (同时下载的目录数)
  NAS_BASE_PATH  = ${NAS_BASE_PATH}
───────────────────────────────────────────────────────────────────────────────
`);
    process.exit(0);
  }

  // 判断 arg1 是 TOS 路径还是列表文件
  const isTosPath = arg1.startsWith('tos://') || arg1.startsWith('xs-data-gl');
  const isFile = fs.existsSync(arg1) && fs.statSync(arg1).isFile();

  // 确定输出目录
  const outputDir = arg2 || '/home/adams/data';
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
    console.log(`创建输出目录：${outputDir}`);
  }

  if (isTosPath) {
    const dirName = extractDirName(arg1);
    const finalOutputDir = path.join(outputDir, dirName);
    const { bucket, key: prefix } = parseTosPath(arg1);

    console.log(`下载模式：单个目录`);
    console.log(`TOS 路径：${arg1}`);
    console.log(`Bucket：${bucket}`);
    console.log(`目标目录：${finalOutputDir}`);

    const tosFiles = await getAllFiles(prefix, bucket);
    if (tosFiles.length === 0) {
      console.log('未找到文件或目录为空');
      process.exit(0);
    }

    // 构建已存在文件的映射（检查 finalOutputDir 和其他子目录）
    let existingFilesMap = new Map();
    let existingSource = null;

    // 优先检查目标目录
    if (fs.existsSync(finalOutputDir)) {
      const files = getLocalFilesWithSize(finalOutputDir);
      if (files.length > 0) {
        existingSource = finalOutputDir;
        for (const file of files) {
          existingFilesMap.set(file.relativePath, { size: file.size, path: file.path });
        }
      }
    }

    // 如果目标目录没有文件或不存在，检查其他子目录
    if (existingFilesMap.size === 0) {
      const existingDir = findExistingDirInOutputDir(outputDir, dirName);
      if (existingDir) {
        console.log(`\n✓ 在目标目录下找到已存在的数据：${existingDir}`);
        const files = getLocalFilesWithSize(existingDir);
        existingSource = existingDir;
        for (const file of files) {
          existingFilesMap.set(file.relativePath, { size: file.size, path: file.path });
        }
      }
    } else {
      console.log(`\n✓ 目标目录已存在，检查文件完整性...`);
    }

    // 检查文件是否完全一致
    if (existingFilesMap.size > 0) {
      let matchedCount = 0;
      let mismatchedFiles = [];

      for (const tosFile of tosFiles) {
        const relativePath = tosFile.key.replace(prefix, '').replace(/^\//, '');
        const existing = existingFilesMap.get(relativePath);

        if (existing && existing.size === tosFile.size) {
          matchedCount++;
        } else {
          mismatchedFiles.push({
            ...tosFile,
            relativePath,
            reason: !existing ? '缺失' : '大小不同'
          });
        }
      }

      const totalTosFiles = tosFiles.length;
      const totalExistingFiles = existingFilesMap.size;

      console.log(`TOS 文件数：${totalTosFiles} | 已存在文件数：${totalExistingFiles} | 匹配：${matchedCount}`);

      if (matchedCount === totalTosFiles && totalTosFiles === totalExistingFiles) {
        console.log(`✓ 文件完全一致，跳过下载`);
        process.exit(0);
      }

      if (mismatchedFiles.length > 0) {
        console.log(`需要下载：${mismatchedFiles.length} 个文件`);
        console.log('─'.repeat(60));

        // 创建目标目录
        if (!fs.existsSync(finalOutputDir)) {
          fs.mkdirSync(finalOutputDir, { recursive: true });
        }

        let completedBytes = 0;
        let lastProgressTime = Date.now();
        const totalBytes = mismatchedFiles.reduce((s, f) => s + f.size, 0);
        let downloaded = 0;
        let failed = 0;

        for (const file of mismatchedFiles) {
          const savePath = path.join(finalOutputDir, file.relativePath);
          const dir = path.dirname(savePath);
          if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
          }

          const result = await downloadFile(file.key, savePath, bucket);
          if (result.success) {
            downloaded++;
            completedBytes += file.size;
            const percent = ((completedBytes / totalBytes) * 100).toFixed(1);
            const speed = formatSize((completedBytes / (Date.now() - lastProgressTime) * 1000));
            process.stdout.write(`\r  进度：${downloaded}/${mismatchedFiles.length} (${percent}%) | ${speed}/s`);
          } else {
            failed++;
            console.log(`\n  ✗ 下载失败 ${file.relativePath}: ${result.error}`);
          }
        }

        console.log(`\n\n补充下载完成！成功：${downloaded}, 失败：${failed}, 已存在：${matchedCount}`);
        process.exit(failed > 0 ? 1 : 0);
      }
    }

    // 没有已存在的文件，执行正常下载
    console.log(`\n找到 ${tosFiles.length} 个文件 (${formatSize(tosFiles.reduce((s, f) => s + f.size, 0))})`);

    const subDirs = await getSubDirectories(prefix, bucket);
    if (subDirs.length > 0) {
      console.log(`\n检测到 ${subDirs.length} 个子目录，开始并行下载...`);
      console.log('─'.repeat(80));
      for (const subDir of subDirs) {
        console.log(`  - ${subDir}`);
      }
      console.log('─'.repeat(80));
      await downloadMultipleDirectories(subDirs, finalOutputDir, prefix, bucket);
    } else {
      await batchDownload(tosFiles, finalOutputDir, prefix, dirName, false, bucket);
    }

  } else if (isFile) {
    // 列表文件批量下载模式
    console.log(`下载模式：批量下载`);
    console.log(`列表文件：${arg1}`);
    console.log(`目标目录：${outputDir}`);

    const downloadList = readDownloadList(arg1);

    if (downloadList.length === 0) {
      console.log('下载列表为空');
      process.exit(1);
    }

    await batchDownloadAll(downloadList, outputDir);

  } else {
    // 未知模式
    console.log(`错误：无法识别的参数 '${arg1}'`);
    console.log('  - 如果是 TOS 路径，请以 tos:// 开头');
    console.log('  - 如果是列表文件，请确保文件存在');
    console.log('\n使用 node download.js 查看帮助');
    process.exit(1);
  }
})();
