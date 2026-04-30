#!/usr/bin/env node
/**
 * TOS CLI Utility Functions
 * 
 * Common utilities used across the TOS CLI tool.
 */

/**
 * Format bytes to human-readable size
 * @param {number} bytes - Size in bytes
 * @returns {string} - Formatted size string (e.g., "1.5 MB")
 */
function formatSize(bytes) {
  if (bytes === undefined || bytes === null) return '未知';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let size = bytes;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i++;
  }
  return size.toFixed(1) + ' ' + units[i];
}

/**
 * Parse TOS path to extract bucket and object key
 * @param {string} tosPath - TOS path (e.g., "tos://bucket-name/path/to/object")
 * @returns {{bucket: string, key: string}} - Parsed bucket and key
 */
function parseTosPath(tosPath) {
  if (!tosPath || typeof tosPath !== 'string') {
    throw new Error('Invalid TOS path: must be a non-empty string');
  }
  
  let cleanPath = tosPath.replace(/^tos:\/\//, '').trim();
  const parts = cleanPath.split('/');
  const bucket = parts[0];
  const key = parts.slice(1).join('/');
  
  return { bucket, key };
}

/**
 * Extract directory name from TOS path
 * @param {string} tosPath - TOS path
 * @returns {string} - Directory name (last part of path)
 */
function extractDirName(tosPath) {
  if (!tosPath || typeof tosPath !== 'string') {
    return 'unknown';
  }
  
  const cleanPath = tosPath.replace(/^tos:\/\//, '').replace(/\/$/, '').trim();
  const parts = cleanPath.split('/').filter(p => p);

  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].trim()) {
      return parts[i].trim();
    }
  }
  return 'unknown';
}

/**
 * Extract timestamp identifier from TOS path
 * Looks for pattern like "2026-03-16-11-24-00_T6-C700009"
 * @param {string} tosPath - TOS path
 * @returns {string} - Timestamp identifier
 */
function extractTimestampId(tosPath) {
  const cleanPath = tosPath.replace(/^tos:\/\//, '').replace(/\/$/, '');
  const parts = cleanPath.split('/');
  const lastPart = parts[parts.length - 1];

  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (/^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}/.test(part)) {
      return part;
    }
  }

  return lastPart;
}

/**
 * Parse download list item (TOS path with optional vehicle model)
 * @param {string} line - Line from download list (format: "tos_path|vehicle_model")
 * @returns {{tosPath: string|null, vehicleModel: string|null}} - Parsed item
 */
function parseDownloadItem(line) {
  if (!line || typeof line !== 'string') {
    return { tosPath: null, vehicleModel: null };
  }
  
  const parts = line.split('|');
  const tosPath = parts[0]?.trim() || '';
  const vehicleModel = parts[1] ? parts[1].trim() : null;
  
  return { tosPath, vehicleModel };
}

/**
 * Read and parse download list file
 * @param {string} listPath - Path to download list file
 * @returns {string[]} - Array of non-empty, non-comment lines
 */
function readDownloadList(listPath) {
  const fs = require('fs');
  
  if (!fs.existsSync(listPath)) {
    throw new Error(`Download list file not found: ${listPath}`);
  }

  const content = fs.readFileSync(listPath, 'utf-8');
  const lines = content.split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('#'));

  return lines;
}

module.exports = {
  formatSize,
  parseTosPath,
  extractDirName,
  extractTimestampId,
  parseDownloadItem,
  readDownloadList
};
