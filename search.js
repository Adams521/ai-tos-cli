#!/usr/bin/env node
/**
 * TOS CLI Directory Search Tool
 * Fuzzy and exact directory search with pagination support
 */

const { TosClient } = require('@volcengine/tos-sdk');
const { loadConfig } = require('./config');

const MAX_SCAN_DEPTH = 10;
const MAX_RESULTS = 50;

function createClient(config) {
  return new TosClient({
    accessKeyId: config.ak,
    accessKeySecret: config.sk,
    region: config.region,
    endpoint: config.endpoint
  });
}

function extractDirectoryPath(key) {
  const parts = key.split('/').filter(p => p.length > 0);
  if (parts.length <= 1) return '';
  return parts.slice(0, -1).join('/') + '/';
}

function getPathDepth(path) {
  return path.split('/').filter(p => p.length > 0).length;
}

function normalizePath(path) {
  if (!path) return '';
  const normalized = path.replace(/^\/+|\/+$/g, '');
  return normalized ? normalized + '/' : '';
}

/**
 * Search directories by keyword (fuzzy match, case-insensitive)
 * @param {string} searchBase - Base path to search (e.g., "" for root)
 * @param {string} keyword - Keyword to search for
 * @param {number} maxResults - Maximum results (default: 50)
 * @returns {Promise<string[]>} - Matching directory paths
 */
async function searchDirectory(searchBase = '', keyword = '', maxResults = MAX_RESULTS) {
  const config = loadConfig();
  const client = createClient(config);
  const bucket = config.bucket;
  
  const normalizedBase = normalizePath(searchBase);
  const keywordLower = keyword.toLowerCase();
  
  console.log(`🔍 在 tos://${bucket}/ 中搜索 "${keyword}"`);
  console.log('═'.repeat(80));
  
  const matchingDirs = new Set();
  const allDirs = new Set();
  let marker = '';
  let totalScanned = 0;
  
  do {
    const res = await client.listObjects({
      bucket: bucket,
      prefix: normalizedBase,
      maxKeys: 1000,
      marker: marker
    });
    
    const contents = res.Contents || res.data?.Contents || [];
    
    for (const obj of contents) {
      if (obj.Size === 0) continue;
      
      totalScanned++;
      
      const dirPath = extractDirectoryPath(obj.Key);
      if (!dirPath) continue;
      
      if (getPathDepth(dirPath) > MAX_SCAN_DEPTH) continue;
      
      allDirs.add(dirPath);
    }
    
    marker = res.NextMarker || res.data?.NextMarker || '';
  } while (marker);
  
  for (const dir of allDirs) {
    if (keywordLower === '' || dir.toLowerCase().includes(keywordLower)) {
      matchingDirs.add(dir);
    }
  }
  
  const sortedResults = Array.from(matchingDirs)
    .sort((a, b) => a.length - b.length)
    .slice(0, maxResults);
  
  console.log();
  if (sortedResults.length > 0) {
    console.log(`✅ 找到 ${sortedResults.length} 个匹配结果 (共扫描 ${totalScanned} 个对象)`);
    console.log('─'.repeat(80));
    
    sortedResults.forEach((dir, index) => {
      console.log(`  ${index + 1}. tos://${bucket}/${dir}`);
    });
    
    console.log('─'.repeat(80));
    console.log(`💡 使用以下命令下载:`);
    console.log(`   ./download tos://${bucket}/${sortedResults[0]} <目标目录>`);
  } else {
    console.log(`❌ 未找到匹配结果 (共扫描 ${totalScanned} 个对象)`);
  }
  
  return sortedResults.map(dir => `tos://${bucket}/${dir}`);
}

/**
 * Find exact directory match by name (case-insensitive)
 * @param {string} searchBase - Base path to search
 * @param {string} dirName - Exact directory name to find
 * @returns {Promise<string[]>} - Matching directory paths
 */
async function findExactDirectory(searchBase = '', dirName = '') {
  const config = loadConfig();
  const client = createClient(config);
  const bucket = config.bucket;
  
  const normalizedBase = normalizePath(searchBase);
  const dirNameLower = dirName.toLowerCase();
  
  console.log(`🔍 在 tos://${bucket}/ 中精确查找 "${dirName}"`);
  console.log('═'.repeat(80));
  
  const matchingDirs = new Set();
  let marker = '';
  let totalScanned = 0;
  
  do {
    const res = await client.listObjects({
      bucket: bucket,
      prefix: normalizedBase,
      maxKeys: 1000,
      marker: marker
    });
    
    const contents = res.Contents || res.data?.Contents || [];
    
    for (const obj of contents) {
      if (obj.Size === 0) continue;
      
      totalScanned++;
      
      const dirPath = extractDirectoryPath(obj.Key);
      if (!dirPath) continue;
      
      if (getPathDepth(dirPath) > MAX_SCAN_DEPTH) continue;
      
      const parts = dirPath.replace(/\/+$/g, '').split('/');
      const lastDirName = parts[parts.length - 1];
      
      if (lastDirName.toLowerCase() === dirNameLower) {
        matchingDirs.add(dirPath);
      }
    }
    
    marker = res.NextMarker || res.data?.NextMarker || '';
  } while (marker);
  
  const sortedResults = Array.from(matchingDirs)
    .sort((a, b) => a.length - b.length)
    .slice(0, MAX_RESULTS);
  
  console.log();
  if (sortedResults.length > 0) {
    console.log(`✅ 找到 ${sortedResults.length} 个匹配结果 (共扫描 ${totalScanned} 个对象)`);
    console.log('─'.repeat(80));
    
    sortedResults.forEach((dir, index) => {
      console.log(`  ${index + 1}. tos://${bucket}/${dir}`);
    });
    
    console.log('─'.repeat(80));
    console.log(`💡 使用以下命令下载:`);
    console.log(`   ./download tos://${bucket}/${sortedResults[0]} <目标目录>`);
  } else {
    console.log(`❌ 未找到匹配结果 (共扫描 ${totalScanned} 个对象)`);
  }
  
  return sortedResults.map(dir => `tos://${bucket}/${dir}`);
}

async function main() {
  const args = process.argv.slice(2);
  
  if (args.length === 0 || args[0] === '-h' || args[0] === '--help') {
    console.log(`
TOS CLI 目录搜索工具
════════════════════════════════════════════════════════════════════════════════

用法:
  node search.js <keyword>           # 模糊搜索
  node search.js --exact <dirname>   # 精确匹配
  node search.js --help              # 显示帮助

参数:
  keyword     要搜索的关键词 (模糊匹配, 不区分大小写)
  --exact     精确匹配模式, 匹配目录名称
  dirname     要精确匹配的目录名称

示例:
  node search.js WHZK001             # 搜索包含 WHZK001 的目录
  node search.js --exact WHZK001     # 精确查找名为 WHZK001 的目录
  node search.js 2026-04-13          # 搜索包含日期的目录

限制:
  - 最大扫描深度: ${MAX_SCAN_DEPTH} 层
  - 最大结果数量: ${MAX_RESULTS} 个
  - 搜索超时: 60 秒

退出码:
  0 - 找到匹配结果
  1 - 未找到匹配结果
  2 - 错误 (参数错误、权限问题、超时等)
`);
    process.exit(0);
  }
  
  // Validation: check for keyword/dirName
  let keyword;
  let isExactMode = false;
  
  if (args[0] === '--exact') {
    isExactMode = true;
    keyword = args[1];
    if (!keyword) {
      console.error('❌ 错误：请指定要查找的目录名称');
      process.exit(2);
    }
  } else {
    keyword = args[0];
  }
  
  // Validation: empty keyword
  if (!keyword || keyword.trim() === '') {
    console.error('❌ 错误：关键词不能为空');
    process.exit(2);
  }
  
  // Validation: special characters
  if (keyword.match(/[/*?]/)) {
    console.error('❌ 错误：关键词不能包含特殊字符 (/, *, ?)');
    process.exit(2);
  }
  
  // Timeout wrapper
  const SEARCH_TIMEOUT = 60000; // 60 seconds
  
  try {
    const results = await Promise.race([
      isExactMode ? findExactDirectory('', keyword) : searchDirectory('', keyword),
      new Promise((_, reject) => 
        setTimeout(() => reject(new Error('搜索超时 (60s)')), SEARCH_TIMEOUT)
      )
    ]);
    
    // Exit code based on results
    if (results && results.length > 0) {
      process.exit(0);  // Found matches
    } else {
      process.exit(1);  // No matches
    }
  } catch (e) {
    // Permission error detection
    if (e.message.includes('AccessDenied') || 
        e.message.includes('signature') ||
        e.message.includes('The request signature')) {
      console.error('❌ 错误：权限不足 - 检查 AK/SK 是否有 ListBucket 权限');
      process.exit(2);
    }
    
    // Timeout error
    if (e.message.includes('超时') || e.message.includes('timeout')) {
      console.error('❌ 错误：', e.message);
      process.exit(2);
    }
    
    // Other errors
    console.error('❌ 错误：', e.message);
    process.exit(2);
  }
}

module.exports = {
  searchDirectory,
  findExactDirectory
};

if (require.main === module) {
  main();
}
