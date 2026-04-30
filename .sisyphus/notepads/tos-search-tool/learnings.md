## Search Fallback Integration in download.js

### What Worked

**1. Helper Functions Added (lines 32-122):**
- `extractKeywordFromPath()` - Extracts last part of TOS path for search keyword
- `readUserSelection()` - Interactive readline with 30s timeout
- `searchDirectory()` - Copied from search.js, limited to 5 results

**2. Integration Point (lines 1303-1347):**
After `getAllFiles()` returns empty array:
- Extract keyword from user input path
- Call `searchDirectory('', keyword, 5)` 
- Show numbered results (1-5)
- Wait for user selection with timeout
- On valid selection: re-run `getAllFiles()` with new prefix
- Continue normal download flow

**3. Key Design Decisions:**
- Copied search logic instead of importing (avoids module dependency issues)
- Used `const` for variables that get reassigned in fallback (works in async IIFE scope)
- 30-second timeout prevents hanging
- User can cancel with 'q' or timeout

### Code Pattern

```javascript
// Fallback trigger
if (tosFiles.length === 0) {
  const keyword = extractKeywordFromPath(arg1);
  const results = await searchDirectory('', keyword, 5);
  
  // Interactive selection
  const selected = await readUserSelection(results.length);
  
  // Update all state variables
  tosFiles = newTosFiles;
  prefix = newPrefix;
  dirName = newDirName;
  finalOutputDir = newFinalOutputDir;
}
```

### Testing Scenarios
1. Non-existent directory → shows search results → select → continues download
2. Non-existent directory → press 'q' → exits gracefully
3. Non-existent directory → wait 35s → timeout → exits gracefully
4. No search results → exits with error message
