#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

// download_list.txt 文件路径
const LIST_FILE = path.join(__dirname, 'download_list.txt');

// 用法检查
const tosPath = process.argv[2];
const vehicleModel = process.argv[3];

if (!tosPath || !vehicleModel) {
  console.log(`
TOS 下载列表添加工具
────────────────────────────────────────────────────────────

用法:
  node add.js <tos_path> <vehicle_model>

参数说明:
  tos_path       - TOS 路径，格式：tos://your-bucket/path/to/dir/
  vehicle_model  - 车型代码，如：MODEL-001

示例:
  node add.js tos://your-bucket/path/to/dir/ MODEL-001

输出:
  添加后会写入到 download_list.txt 文件，格式为:
  tos://your-bucket/path/to/dir/|MODEL-001
───────────────────────────────────────────────────────────────────────────────
`);
  process.exit(0);
}

// 验证 TOS 路径格式
if (!tosPath.startsWith('tos://')) {
  console.error('错误：TOS 路径必须以 tos:// 开头');
  process.exit(1);
}

// 读取现有列表
let existingContent = '';
let existingLines = [];

if (fs.existsSync(LIST_FILE)) {
  existingContent = fs.readFileSync(LIST_FILE, 'utf-8');
  existingLines = existingContent.split('\n');
}

// 检查是否已存在
const tosPathLower = tosPath.toLowerCase();
const tosPathClean = tosPath.replace(/\/$/, '');
let alreadyExists = false;

for (let i = 0; i < existingLines.length; i++) {
  const line = existingLines[i].trim();
  if (line.startsWith('#') || line.length === 0) continue;

  const [existingPath] = line.split('|');
  if (existingPath.toLowerCase().replace(/\/$/, '') === tosPathClean.toLowerCase()) {
    alreadyExists = true;
    console.log(`提示：该 TOS 路径已存在于列表中（第 ${i + 1} 行）`);
    break;
  }
}

if (alreadyExists) {
  console.log('无需重复添加');
  process.exit(0);
}

// 添加新行
const newLine = `${tosPath}|${vehicleModel}`;
const hasContent = existingContent.trim().length > 0;
const newContent = existingContent.trimEnd() + (hasContent ? '\n' : '') + newLine + '\n';

fs.writeFileSync(LIST_FILE, newContent);

console.log('✓ 添加成功');
console.log(`  TOS 路径：${tosPath}`);
console.log(`  车型：${vehicleModel}`);
console.log(`  文件：${LIST_FILE}`);
