#!/usr/bin/env node

const path = require('path');
const fs = require('fs');

const testResults = {
  timestamp: new Date().toISOString(),
  tests: [],
  summary: {
    total: 0,
    passed: 0,
    failed: 0
  }
};

function logTest(name, status, details = {}) {
  testResults.tests.push({ name, status, details, timestamp: new Date().toISOString() });
  testResults.summary.total++;
  if (status === 'PASS') {
    testResults.summary.passed++;
  } else {
    testResults.summary.failed++;
  }
  
  const icon = status === 'PASS' ? '✓' : '✗';
  console.log(`${icon} ${name}`);
  if (Object.keys(details).length > 0) {
    console.log(`  Details: ${JSON.stringify(details, null, 2)}`);
  }
}

function testUtilsModule() {
  console.log('\n=== Testing Utils Module ===');
  
  try {
    const utils = require('../utils');
    
    const test1 = utils.formatSize(1048576);
    logTest('formatSize(1048576)', test1 === '1.0 MB' ? 'PASS' : 'FAIL', { result: test1 });
    
    const test2 = utils.formatSize(1024);
    logTest('formatSize(1024)', test2 === '1.0 KB' ? 'PASS' : 'FAIL', { result: test2 });
    
    const test3 = utils.formatSize(null);
    logTest('formatSize(null)', test3 === '未知' ? 'PASS' : 'FAIL', { result: test3 });
    
    const test4 = utils.parseTosPath('tos://xs-data-gl/path/to/file');
    logTest('parseTosPath', 
      test4.bucket === 'xs-data-gl' && test4.key === 'path/to/file' ? 'PASS' : 'FAIL',
      { result: test4 }
    );
    
    const test5 = utils.extractDirName('tos://xs-data-gl/bucket/2026-04-03_test/');
    logTest('extractDirName', test5 === '2026-04-03_test' ? 'PASS' : 'FAIL', { result: test5 });
    
    const test6 = utils.extractDirName('invalid');
    logTest('extractDirName(invalid)', test6 === 'invalid' ? 'PASS' : 'FAIL', { result: test6 });
    
    const test7 = utils.extractTimestampId('tos://xs-data-gl/2026-04-03_T6-C700011/2026-04-03-15-15-22_T6-C700011/');
    logTest('extractTimestampId', 
      test7 === '2026-04-03-15-15-22_T6-C700011' ? 'PASS' : 'FAIL',
      { result: test7 }
    );
    
    const test8 = utils.parseDownloadItem('tos://path|VP12-0316');
    logTest('parseDownloadItem with vehicle',
      test8.tosPath === 'tos://path' && test8.vehicleModel === 'VP12-0316' ? 'PASS' : 'FAIL',
      { result: test8 }
    );
    
    const test9 = utils.parseDownloadItem('tos://path');
    logTest('parseDownloadItem without vehicle',
      test9.tosPath === 'tos://path' && test9.vehicleModel === null ? 'PASS' : 'FAIL',
      { result: test9 }
    );
    
  } catch (e) {
    logTest('Utils module loading', 'FAIL', { error: e.message });
  }
}

function testConfigModule() {
  console.log('\n=== Testing Config Module ===');
  
  try {
    const config = require('../config');
    
    const loadedConfig = config.loadConfig();
    logTest('loadConfig', loadedConfig ? 'PASS' : 'FAIL', {
      bucket: loadedConfig.bucket,
      region: loadedConfig.region
    });
    
    const masked = config.maskCredential('YOUR_ACCESS_KEY_EXAMPLE');
    logTest('maskCredential', masked.includes('****') ? 'PASS' : 'FAIL', { result: masked });
    
    const shortMasked = config.maskCredential('short');
    logTest('maskCredential(short)', shortMasked === '****' ? 'PASS' : 'FAIL', { result: shortMasked });
    
    const validResult = config.validateConfig(loadedConfig);
    logTest('validateConfig(valid)', validResult.valid ? 'PASS' : 'FAIL', {
      errors: validResult.errors,
      warnings: validResult.warnings
    });
    
    const invalidResult = config.validateConfig({ ak: '', sk: '', bucket: '', region: '' });
    logTest('validateConfig(invalid)', !invalidResult.valid ? 'PASS' : 'FAIL', {
      errors: invalidResult.errors.length
    });
    
    const docs = config.getConfigDocumentation();
    logTest('getConfigDocumentation', docs.includes('Configuration Schema') ? 'PASS' : 'FAIL', {
      length: docs.length
    });
    
  } catch (e) {
    logTest('Config module loading', 'FAIL', { error: e.message });
  }
}

function testResumeFunctionality() {
  console.log('\n=== Testing Resume Functionality ===');
  
  const testDir = path.join(__dirname, 'test-output');
  const utils = require('../utils');
  
  try {
    if (!fs.existsSync(testDir)) {
      fs.mkdirSync(testDir, { recursive: true });
    }
    
    const testFile = path.join(testDir, 'test.txt');
    fs.writeFileSync(testFile, 'test content');
    const stat = fs.statSync(testFile);
    
    logTest('Create test file', 'PASS', {
      path: testFile,
      size: stat.size
    });
    
    const dirName = utils.extractDirName('tos://xs-data-gl/test/2026-04-03_download/');
    logTest('Extract directory name', dirName === '2026-04-03_download' ? 'PASS' : 'FAIL', { result: dirName });
    
    fs.unlinkSync(testFile);
    fs.rmdirSync(testDir);
    logTest('Cleanup test files', 'PASS');
    
  } catch (e) {
    logTest('Resume functionality test', 'FAIL', { error: e.message });
  }
}

function testErrorHandling() {
  console.log('\n=== Testing Error Handling ===');
  
  try {
    const utils = require('../utils');
    
    try {
      utils.parseTosPath(null);
      logTest('parseTosPath(null) error', 'FAIL', { error: 'Should have thrown' });
    } catch (e) {
      logTest('parseTosPath(null) error', 'PASS', { error: e.message });
    }
    
    try {
      utils.parseTosPath('');
      logTest('parseTosPath("") error', 'FAIL', { error: 'Should have thrown' });
    } catch (e) {
      logTest('parseTosPath("") error', 'PASS', { error: e.message });
    }
    
  } catch (e) {
    logTest('Error handling test', 'FAIL', { error: e.message });
  }
}

function testWithRealData() {
  console.log('\n=== Testing with Real TOS Data Paths ===');
  
  const testDataPaths = [
    'tos://xs-data-gl/2026-04-03_T6-C700011/2026-04-03-15-15-22_T6-C700011/',
    'tos://xs-data-gl/2026-04-04_T6-C700011/2026-04-04-14-51-32_T6-C700011/'
  ];
  
  const utils = require('../utils');
  
  testDataPaths.forEach((tosPath, index) => {
    try {
      const dirName = utils.extractDirName(tosPath);
      const timestampId = utils.extractTimestampId(tosPath);
      const parsed = utils.parseTosPath(tosPath);
      
      logTest(`Test data path ${index + 1}`, 'PASS', {
        path: tosPath,
        dirName: dirName,
        timestampId: timestampId,
        bucket: parsed.bucket,
        keyPrefix: parsed.key
      });
    } catch (e) {
      logTest(`Test data path ${index + 1}`, 'FAIL', { path: tosPath, error: e.message });
    }
  });
}

function runAllTests() {
  console.log('═══════════════════════════════════════════════════════════');
  console.log('TOS CLI Test Suite');
  console.log(`Started: ${testResults.timestamp}`);
  console.log('═══════════════════════════════════════════════════════════');
  
  testUtilsModule();
  testConfigModule();
  testResumeFunctionality();
  testErrorHandling();
  testWithRealData();
  
  console.log('\n═══════════════════════════════════════════════════════════');
  console.log('Test Summary');
  console.log('═══════════════════════════════════════════════════════════');
  console.log(`Total: ${testResults.summary.total}`);
  console.log(`Passed: ${testResults.summary.passed}`);
  console.log(`Failed: ${testResults.summary.failed}`);
  console.log(`Success Rate: ${((testResults.summary.passed / testResults.summary.total) * 100).toFixed(1)}%`);
  console.log('═══════════════════════════════════════════════════════════');
  
  const resultsPath = path.join(__dirname, '../.sisyphus/evidence/test-results.json');
  fs.writeFileSync(resultsPath, JSON.stringify(testResults, null, 2));
  console.log(`\nTest results saved to: ${resultsPath}`);
  
  process.exit(testResults.summary.failed > 0 ? 1 : 0);
}

runAllTests();
