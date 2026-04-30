#!/usr/bin/env node
/**
 * TOS CLI Configuration Module
 * 
 * Priority: Environment Variables > Config File > Defaults
 * 
 * Supports:
 * 1. Environment variables (highest priority)
 * 2. Config file (~/.tos-cli/config.json)
 * 3. Hardcoded defaults (fallback)
 * 
 * Security: Credentials are masked in logs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

/**
 * Default Configuration Values
 * 
 * @property {string} ak - Access Key ID for TOS authentication
 * @property {string} sk - Secret Key for TOS authentication (Base64 encoded)
 * @property {string} bucket - Default TOS bucket name
 * @property {string} region - TOS region identifier
 * @property {string} endpoint - TOS endpoint URL
 * @property {string} nasBasePath - Base path for NAS storage (for local data lookup)
 */
const DEFAULT_CONFIG = {
  ak: '',
  sk: '',
  bucket: '',
  region: 'cn-shanghai',
  endpoint: 'tos-cn-shanghai.volces.com',
  nasBasePath: '/mnt/nfs/data/'
};

// 多 bucket 凭证映射 (通过环境变量或配置文件加载)
const BUCKET_CREDENTIALS = {};

/**
 * Configuration Validation Schema
 * Defines required fields and validation rules
 */
const CONFIG_SCHEMA = {
  ak: {
    required: true,
    type: 'string',
    minLength: 1,
    envVar: 'TOS_AK',
    description: 'Access Key ID for TOS authentication'
  },
  sk: {
    required: true,
    type: 'string',
    minLength: 1,
    envVar: 'TOS_SK',
    description: 'Secret Key for TOS authentication'
  },
  bucket: {
    required: true,
    type: 'string',
    minLength: 1,
    pattern: /^[a-z0-9-]+$/,
    envVar: 'TOS_BUCKET',
    description: 'TOS bucket name (lowercase letters, numbers, hyphens)'
  },
  region: {
    required: true,
    type: 'string',
    pattern: /^[a-z]+-[a-z]+$/,
    envVar: 'TOS_REGION',
    description: 'TOS region (e.g., cn-shanghai)'
  },
  endpoint: {
    required: true,
    type: 'string',
    pattern: /^tos-[a-z]+-[a-z]+\.volces\.com$/,
    envVar: 'TOS_ENDPOINT',
    description: 'TOS endpoint URL'
  },
  nasBasePath: {
    required: false,
    type: 'string',
    default: '/mnt/nfs/测试数据/',
    envVar: 'TOS_NAS_BASE_PATH',
    description: 'Base path for NAS storage (optional)'
  }
};

// Config file path
const CONFIG_DIR = path.join(os.homedir(), '.tos-cli');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

/**
 * Mask credential for logging
 * Shows only first 8 and last 4 characters
 * @param {string} credential - The credential to mask
 * @returns {string} - Masked credential
 */
function maskCredential(credential) {
  if (!credential || credential.length < 12) {
    return '****';
  }
  return credential.substring(0, 8) + '****' + credential.substring(credential.length - 4);
}

/**
 * Validate configuration against schema
 * @param {object} config - Configuration object to validate
 * @returns {{valid: boolean, errors: string[], warnings: string[]}} - Validation result
 */
function validateConfig(config) {
  const errors = [];
  const warnings = [];

  for (const [key, schema] of Object.entries(CONFIG_SCHEMA)) {
    const value = config[key];

    if (schema.required && (value === undefined || value === null || value.trim() === '')) {
      errors.push(`${key} is required (${schema.description})`);
      continue;
    }

    if (value === undefined || value === null) {
      continue;
    }

    if (schema.type === 'string' && typeof value !== 'string') {
      errors.push(`${key} must be a string`);
      continue;
    }

    if (schema.minLength && value.length < schema.minLength) {
      errors.push(`${key} must be at least ${schema.minLength} characters`);
      continue;
    }

    if (schema.pattern && !schema.pattern.test(value)) {
      errors.push(`${key} format is invalid. ${schema.description}`);
      continue;
    }
  }

  if (config.nasBasePath && !fs.existsSync(config.nasBasePath)) {
    warnings.push(`NAS path does not exist: ${config.nasBasePath}`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings
  };
}

/**
 * Load configuration from multiple sources
 * Priority: env vars > config file > defaults
 * @returns {object} - Configuration object
 */
function loadConfig() {
  let config = { ...DEFAULT_CONFIG };
  let sources = {
    env: {},
    file: {},
    defaults: DEFAULT_CONFIG
  };

  // 1. Load from config file
  if (fs.existsSync(CONFIG_FILE)) {
    try {
      const fileContent = fs.readFileSync(CONFIG_FILE, 'utf-8');
      const fileConfig = JSON.parse(fileContent);
      sources.file = fileConfig;
      
      config.ak = fileConfig.ak || config.ak;
      config.sk = fileConfig.sk || config.sk;
      config.bucket = fileConfig.bucket || config.bucket;
      config.region = fileConfig.region || config.region;
      config.endpoint = fileConfig.endpoint || config.endpoint;
      if (fileConfig.nasBasePath) {
        config.nasBasePath = fileConfig.nasBasePath;
      }
    } catch (e) {
      console.error(`Warning: Failed to load config file: ${e.message}`);
    }
  }

  // 2. Override with environment variables
  if (process.env.TOS_AK) {
    sources.env.ak = process.env.TOS_AK;
    config.ak = process.env.TOS_AK;
  }
  if (process.env.TOS_SK) {
    sources.env.sk = process.env.TOS_SK;
    config.sk = process.env.TOS_SK;
  }
  if (process.env.TOS_BUCKET) {
    sources.env.bucket = process.env.TOS_BUCKET;
    config.bucket = process.env.TOS_BUCKET;
  }
  if (process.env.TOS_REGION) {
    sources.env.region = process.env.TOS_REGION;
    config.region = process.env.TOS_REGION;
  }
  if (process.env.TOS_ENDPOINT) {
    sources.env.endpoint = process.env.TOS_ENDPOINT;
    config.endpoint = process.env.TOS_ENDPOINT;
  }
  if (process.env.TOS_NAS_BASE_PATH) {
    sources.env.nasBasePath = process.env.TOS_NAS_BASE_PATH;
    config.nasBasePath = process.env.TOS_NAS_BASE_PATH;
  }

  // 3. Validate
  const validation = validateConfig(config);
  if (!validation.valid) {
    console.error('\nConfiguration validation failed:');
    validation.errors.forEach(err => console.error(`  ✗ ${err}`));
    console.error('\nSuggested fixes:');
    if (validation.errors.some(e => e.includes('required'))) {
      console.error('  1. Set environment variables (e.g., export TOS_AK=your_key)');
      console.error('  2. Or create config file: node config.js init');
      console.error('  3. Or edit existing config: ~/.tos-cli/config.json');
    }
    if (validation.errors.some(e => e.includes('format'))) {
      console.error('  - Check the format requirements in the error messages above');
      console.error('  - Example endpoint: tos-cn-shanghai.volces.com');
      console.error('  - Example region: cn-shanghai');
    }
    process.exit(1);
  }

  if (validation.warnings && validation.warnings.length > 0) {
    validation.warnings.forEach(warn => console.warn(`⚠ Warning: ${warn}`));
  }

  return config;
}

/**
 * Get configuration with masked credentials (for logging)
 * @param {object} config - Configuration object
 * @returns {object} - Configuration with masked credentials
 */
function getConfigForLogging(config) {
  return {
    ...config,
    ak: maskCredential(config.ak),
    sk: maskCredential(config.sk)
  };
}

/**
 * Print current configuration (with masked credentials)
 */
function printConfig() {
  const config = loadConfig();
  const masked = getConfigForLogging(config);
  
  console.log('\nTOS CLI Configuration:');
  console.log('─'.repeat(60));
  console.log(`Access Key:    ${masked.ak}`);
  console.log(`Secret Key:    ${masked.sk}`);
  console.log(`Bucket:        ${config.bucket}`);
  console.log(`Region:        ${config.region}`);
  console.log(`Endpoint:      ${config.endpoint}`);
  console.log(`NAS Base Path: ${config.nasBasePath}`);
  console.log(`Config File:   ${fs.existsSync(CONFIG_FILE) ? CONFIG_FILE : 'Not found'}`);
  console.log('─'.repeat(60));
}

/**
 * Initialize config file with template and documentation
 * Creates config directory and file if they don't exist
 */
function initConfig() {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    console.log(`Created config directory: ${CONFIG_DIR}`);
  }

  if (!fs.existsSync(CONFIG_FILE)) {
    const templateContent = `{
  "_comment": "TOS CLI Configuration - Edit this file with your credentials",
  "_docs": "Priority: Environment Variables > This File > Defaults",
  
  "ak": "YOUR_ACCESS_KEY_HERE",
  "sk": "YOUR_SECRET_KEY_HERE",
  "bucket": "YOUR_BUCKET_NAME",
  "region": "cn-shanghai",
  "endpoint": "tos-cn-shanghai.volces.com",
  "nasBasePath": "/mnt/nfs/data/"
}

Configuration Fields:
  - ak: Access Key ID for TOS authentication (required)
  - sk: Secret Key for TOS authentication (required)
  - bucket: TOS bucket name (required, lowercase letters/numbers/hyphens)
  - region: TOS region (required, format: xx-xxxx, e.g., cn-shanghai)
  - endpoint: TOS endpoint URL (required, format: tos-xx-xxxx.volces.com)
  - nasBasePath: NAS storage base path (optional, for local data lookup)

Environment Variables (override this file):
  - TOS_AK, TOS_SK, TOS_BUCKET, TOS_REGION, TOS_ENDPOINT, TOS_NAS_BASE_PATH

Security: Credentials are masked in logs (shows first 8 and last 4 chars)
`;

    fs.writeFileSync(CONFIG_FILE, templateContent);
    console.log(`Created config file: ${CONFIG_FILE}`);
    console.log('\nNext steps:');
    console.log('  1. Edit the config file with your credentials');
    console.log('  2. Run "node config.js show" to verify configuration');
    console.log('  3. Start using TOS CLI tools');
  } else {
    console.log(`Config file already exists: ${CONFIG_FILE}`);
    console.log('Use "node config.js show" to view current configuration');
  }
}

/**
 * Get configuration schema documentation
 * @returns {string} - Formatted documentation string
 */
function getConfigDocumentation() {
  let doc = '\nTOS CLI Configuration Schema\n';
  doc += '═'.repeat(60) + '\n\n';
  doc += 'Priority: Environment Variables > Config File > Defaults\n\n';
  
  for (const [key, schema] of Object.entries(CONFIG_SCHEMA)) {
    doc += `${key}:\n`;
    doc += `  Description: ${schema.description}\n`;
    doc += `  Required: ${schema.required ? 'Yes' : 'No'}\n`;
    doc += `  Type: ${schema.type}\n`;
    if (schema.minLength) {
      doc += `  Min Length: ${schema.minLength}\n`;
    }
    if (schema.pattern) {
      doc += `  Pattern: ${schema.pattern}\n`;
    }
    if (schema.default) {
      doc += `  Default: ${schema.default}\n`;
    }
    if (schema.envVar) {
      doc += `  Env Var: ${schema.envVar}\n`;
    }
    doc += '\n';
  }
  
  doc += '═'.repeat(60) + '\n';
  return doc;
}

function getBucketCredentials(bucket) {
  return BUCKET_CREDENTIALS[bucket] || {
    ak: DEFAULT_CONFIG.ak,
    sk: DEFAULT_CONFIG.sk,
    region: DEFAULT_CONFIG.region,
    endpoint: DEFAULT_CONFIG.endpoint
  };
}

// Export functions
module.exports = {
  loadConfig,
  maskCredential,
  validateConfig,
  getConfigForLogging,
  printConfig,
  initConfig,
  getConfigDocumentation,
  getBucketCredentials,
  DEFAULT_CONFIG,
  BUCKET_CREDENTIALS,
  CONFIG_FILE,
  CONFIG_DIR,
  CONFIG_SCHEMA
};

// CLI interface
if (require.main === module) {
  const cmd = process.argv[2];
  
  switch (cmd) {
    case 'init':
      initConfig();
      break;
    case 'show':
    case 'print':
      printConfig();
      break;
    case 'schema':
    case 'docs':
      console.log(getConfigDocumentation());
      break;
    case 'help':
    case '-h':
    case '--help':
      console.log(`
TOS CLI Configuration Tool
────────────────────────────────────────────────────────────

Usage: node config.js <command>

Commands:
  init    Initialize config file (~/.tos-cli/config.json)
  show    Show current configuration (credentials masked)
  schema  Show configuration schema and documentation
  help    Show this help message

Environment Variables:
  TOS_AK           Access Key ID
  TOS_SK           Secret Key
  TOS_BUCKET       Bucket name
  TOS_REGION       Region (e.g., cn-shanghai)
  TOS_ENDPOINT     Endpoint URL
  TOS_NAS_BASE_PATH NAS base path

Config File: ${CONFIG_FILE}

Priority: Environment Variables > Config File > Defaults
`);
      break;
    default:
      // Default: just load and show
      try {
        loadConfig();
        console.log('✓ Configuration loaded successfully');
        printConfig();
      } catch (e) {
        console.error('✗ Failed to load configuration:', e.message);
        process.exit(1);
      }
  }
}
