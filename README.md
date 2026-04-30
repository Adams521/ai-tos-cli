# TOS CLI - 火山引擎对象存储批量下载工具

[![Node.js](https://img.shields.io/badge/Node.js-14+-green.svg)](https://nodejs.org/)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

一个基于 Node.js 的火山引擎 TOS（对象存储）批量下载工具，支持多线程并发下载、NAS 本地缓存优先查找。

## ✨ 特性

- 🚀 **多线程并发下载** - 默认 10 线程/目录，可配置
- 📁 **多目录并行** - 默认 3 个目录同时下载
- 💾 **NAS 优先查找** - 本地存在则直接复制，节省带宽
- 📊 **实时进度显示** - 清晰的下载进度和统计
- 🔄 **断点续传** - 自动跳过已下载文件
- ✅ **文件校验** - MD5 比对确保数据完整性
- 🔁 **自动重试** - 网络错误自动重试 3 次

## 📦 安装

### 前置要求

- Node.js 14+
- npm 或 yarn

### 安装步骤

```bash
# 克隆仓库
git clone https://github.com/YOUR_USERNAME/tos-cli.git
cd tos-cli

# 安装依赖
npm install
```

## ⚙️ 配置

### 方式一：环境变量（推荐）

```bash
export TOS_AK="your_access_key"
export TOS_SK="your_secret_key"
export TOS_BUCKET="your_bucket_name"
export TOS_REGION="cn-shanghai"
export TOS_ENDPOINT="tos-cn-shanghai.volces.com"
```

### 方式二：配置文件

```bash
# 初始化配置文件
node config.js init

# 编辑配置
vim ~/.tos-cli/config.json
```

配置文件内容：
```json
{
  "ak": "YOUR_ACCESS_KEY",
  "sk": "YOUR_SECRET_KEY",
  "bucket": "YOUR_BUCKET",
  "region": "cn-shanghai",
  "endpoint": "tos-cn-shanghai.volces.com",
  "nasBasePath": "/path/to/nas/data/"
}
```

### 配置优先级

环境变量 > 配置文件 > 默认值

## 🚀 使用方法

### 方式一：使用 bash 脚本（推荐）

bash 脚本会自动检查并安装 Node.js 和依赖。

```bash
# 添加 TOS 路径到下载列表
./tos-add tos://your-bucket/path/to/data/ vehicle-model

# 批量下载
./tos-download download_list.txt /path/to/output

# 下载单个目录
./tos-download tos://your-bucket/path/to/dir/ /path/to/output

# 查看帮助
./tos-add --help
./tos-download --help
```

### 方式二：使用 node 命令

```bash
# 添加 TOS 路径到下载列表
node add.js tos://your-bucket/path/to/data/ vehicle-model

# 批量下载
node download.js download_list.txt /path/to/output
```

### download_list.txt 格式

```
# 注释行（以 # 开头）
tos://your-bucket/path/to/dir1/|vehicle-model-1
tos://your-bucket/path/to/dir2/|vehicle-model-2
```

- 每行一个 TOS 路径
- 格式：`tos_path|vehicle_model`
- 车型代码用于在 NAS 中查找（可选）
- 以 `#` 开头的行会被忽略

## 📁 目录结构说明

下载时会自动根据 TOS 路径的最后一部分创建目录名：

```
download_list.txt 内容:
  tos://your-bucket/2024-01-01/test-data/

下载后的目录结构:
  /path/to/output/
  └── test-data/
      ├── file1.dbf
      ├── file2.idx
      └── ...
```

## 🔧 配置说明

### 并发数调整

编辑 `download.js` 中的配置：

```javascript
const MAX_CONCURRENT = 10;      // 文件下载并发数（单个目录内）
const DIR_CONCURRENT = 3;       // 目录下载并发数（同时下载多少个目录）
const TIMEOUT = 300000;         // 超时时间 5 分钟
const RETRY_DELAY = 1000;       // 重试延迟 (ms)
```

### NAS 路径配置

NAS 本地缓存功能可加速重复数据的访问。配置 NAS 基础路径后，工具会优先从本地查找数据。

```bash
# 环境变量
export TOS_NAS_BASE_PATH="/path/to/nas/data/"

# 或在配置文件中设置
{
  "nasBasePath": "/path/to/nas/data/"
}
```

## 📖 命令行工具

### tos-api.js - 基础 API 工具

```bash
# 列出文件
node tos-api.js ls [path] [limit]

# 搜索文件
node tos-api.js search <keyword>

# 下载文件
node tos-api.js download <tos-path> <local-path>

# 查看文件信息
node tos-api.js info <tos-path>
```

### config.js - 配置管理

```bash
# 初始化配置
node config.js init

# 查看当前配置（凭证会脱敏显示）
node config.js show

# 查看配置说明
node config.js schema
```

## 📋 示例输出

### 批量下载

```
════════════════════════════════════════════════════════════════════
TOS 批量下载工具 - 多线程不限速 (支持 NAS 查找 + 多目录并发)
════════════════════════════════════════════════════════════════════
存储桶：your-bucket
NAS 路径：/path/to/nas/
基础输出目录：/path/to/output
待下载目录数：3
目录并发数：3 | 文件并发数：10
════════════════════════════════════════════════════════════════════

[1/3] 处理：tos://your-bucket/path1/
  车型：model-a
  ...

[2/3] 处理：tos://your-bucket/path2/
  车型：model-b
  ...

════════════════════════════════════════════════════════════════════
下载汇总报告
════════════════════════════════════════════════════════════════════
总目录数：3
成功：3 | 失败：0
从 NAS 复制：1 个 | 从 TOS 下载：2 个
总文件数：155
════════════════════════════════════════════════════════════════════
```

## 🔒 安全说明

- **永远不要**将 `.env` 文件或包含凭证的配置文件提交到版本控制
- 使用环境变量或 `~/.tos-cli/config.json` 存储凭证
- 配置文件中的凭证会在日志中脱敏显示（仅显示前 8 位和后 4 位）

## 📄 License

MIT License

## 🤝 贡献

欢迎提交 Issue 和 Pull Request！

## 📧 联系方式

如有问题，请提交 Issue。
