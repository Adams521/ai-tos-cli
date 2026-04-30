#!/usr/bin/env node
const { TosClient } = require('@volcengine/tos-sdk');
const { loadConfig, maskCredential, getBucketCredentials } = require('./config');
const { formatSize, parseTosPath } = require('./utils');

const config = loadConfig();
const DEFAULT_BUCKET = config.bucket;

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
    enableVerifySSL: false
  });
  clientCache[bucket] = client;
  return client;
}

async function listObjects(prefix = '', maxKeys = 100, bucket) {
  const targetBucket = bucket || DEFAULT_BUCKET;
  const client = getClient(targetBucket);
  try {
    const res = await client.listObjects({
      bucket: targetBucket,
      prefix: prefix,
      maxKeys: maxKeys
    });

    const contents = res.Contents || res.data?.Contents || [];
    const isTruncated = res.IsTruncated || res.data?.IsTruncated || false;
    const nextMarker = res.NextMarker || res.data?.NextMarker || '';

    if (contents && contents.length > 0) {
      console.log(`\n存储桶：${targetBucket}`);
      console.log(`路径：${prefix || '/'}`);
      console.log('─'.repeat(80));
      console.log('文件大小'.padEnd(15) + '修改时间'.padEnd(25) + '文件路径');
      console.log('─'.repeat(80));

      contents.forEach(obj => {
        const size = formatSize(obj.Size);
        const date = new Date(obj.LastModified).toLocaleString('zh-CN');
        console.log(size.padEnd(15) + date.padEnd(25) + obj.Key);
      });

      console.log('─'.repeat(80));
      console.log(`共 ${contents.length} 个文件`);

      if (isTruncated) {
        console.log(`(结果被截断，下一个标记：${nextMarker})`);
      }
    } else {
      console.log('目录为空');
    }
    return res;
  } catch (e) {
    console.error('错误:', e.message);
    throw e;
  }
}

async function downloadFile(key, savePath, bucket) {
  const targetBucket = bucket || DEFAULT_BUCKET;
  const client = getClient(targetBucket);
  try {
    console.log(`正在下载：${key}`);
    const res = await client.getObjectToFile({
      bucket: targetBucket,
      key: key,
      filePath: savePath
    });
    console.log(`✓ 下载成功：${key} -> ${savePath}`);
    return res;
  } catch (e) {
    console.error('✗ 下载错误:', e.message);
    throw e;
  }
}

async function searchFiles(keyword) {
  console.log(`\n搜索包含 '${keyword}' 的文件:`);
  await listObjects(keyword, 100);
}

async function info(key, bucket) {
  const targetBucket = bucket || DEFAULT_BUCKET;
  const client = getClient(targetBucket);
  try {
    const res = await client.headObject({
      bucket: targetBucket,
      key: key
    });
    const data = res.data || res;
    console.log(`\n文件信息：${key}`);
    console.log('─'.repeat(60));
    console.log(`大小：${formatSize(parseInt(data['content-length'] || data.ContentLength) || 0)}`);
    console.log(`类型：${data['content-type'] || data.ContentType || '未知'}`);
    console.log(`修改时间：${new Date(data['last-modified'] || data.LastModified || '').toLocaleString('zh-CN')}`);
    console.log(`ETag: ${data.etag || data.ETag || '未知'}`);
    console.log(`存储类：${data['x-tos-storage-class'] || data.StorageClass || '未知'}`);
    console.log(`CRC64: ${data['x-tos-hash-crc64ecma'] || '未知'}`);
    return res;
  } catch (e) {
    console.error('错误:', e.message);
    throw e;
  }
}

const cmd = process.argv[2];
const arg1 = process.argv[3];
const arg2 = process.argv[4];

function extractBucketFromPath(tosPath) {
  if (tosPath && tosPath.startsWith('tos://')) {
    const { bucket } = parseTosPath(tosPath);
    return bucket;
  }
  return DEFAULT_BUCKET;
}

(async () => {
  switch (cmd) {
    case 'ls':
    case 'list':
      const lsBucket = arg1 && arg1.startsWith('tos://') ? extractBucketFromPath(arg1) : DEFAULT_BUCKET;
      const lsPrefix = arg1 && arg1.startsWith('tos://') ? parseTosPath(arg1).key : (arg1 || '');
      await listObjects(lsPrefix, arg2 || 100, lsBucket);
      break;
    case 'download':
    case 'get':
    case 'cp':
      if (!arg1 || !arg2) {
        console.log('用法：tos-api.js download <tos-path> <local-path>');
        process.exit(1);
      }
      const dlBucket = extractBucketFromPath(arg1);
      const dlKey = arg1.startsWith('tos://') ? parseTosPath(arg1).key : arg1;
      await downloadFile(dlKey, arg2, dlBucket);
      break;
    case 'search':
    case 'find':
      const searchBucket = arg1 && arg1.startsWith('tos://') ? extractBucketFromPath(arg1) : DEFAULT_BUCKET;
      const searchPrefix = arg1 && arg1.startsWith('tos://') ? parseTosPath(arg1).key : (arg1 || '');
      await listObjects(searchPrefix, 100, searchBucket);
      break;
    case 'info':
    case 'stat':
      if (!arg1) {
        console.log('用法：tos-api.js info <tos-path>');
        process.exit(1);
      }
      const infoBucket = extractBucketFromPath(arg1);
      const infoKey = arg1.startsWith('tos://') ? parseTosPath(arg1).key : arg1;
      await info(infoKey, infoBucket);
      break;
    case 'help':
    case '-h':
    case '--help':
      console.log(`
火山引擎 TOS CLI 工具
────────────────────────────────────────────────────────────
用法：node tos-api.js <command> [options]

命令:
  ls [path] [limit]     列出文件 (默认前 100 个)
  search <keyword>      搜索文件 (按前缀匹配)
  download <src> <dst>  下载文件
  info <path>           查看文件信息
  help                  显示帮助

示例:
  node tos-api.js ls                    # 列出根目录
  node tos-api.js ls 2026-02-23/       # 列出指定目录
  node tos-api.js ls tos://bucket/path # 列出指定 bucket 目录
  node tos-api.js search dbf            # 搜索包含 'dbf' 的文件
  node tos-api.js download tos://bucket/file.txt ./local.txt
  node tos-api.js info tos://bucket/path/to/file
`);
      break;
    default:
      if (cmd) {
        const defaultBucket = cmd.startsWith('tos://') ? extractBucketFromPath(cmd) : DEFAULT_BUCKET;
        const defaultPrefix = cmd.startsWith('tos://') ? parseTosPath(cmd).key : cmd;
        await listObjects(defaultPrefix, arg1 || 100, defaultBucket);
      } else {
        await listObjects('', 100);
      }
  }
})();
