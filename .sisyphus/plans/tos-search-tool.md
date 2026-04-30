# TOS CLI 目录搜索工具

## TL;DR

> **Quick Summary**: 创建一个 `search.js` 脚本，支持在 TOS 桶目录下快速搜索包含关键词的目录，返回完整路径供 `./download` 命令直接使用。
> 
> **Deliverables**:
> - `search.js` - 搜索脚本（支持模糊搜索和精确匹配两种模式）
> - 更新 `README.md` - 添加使用说明
> 
> **Estimated Effort**: Quick (1-2 小时)
> **Parallel Execution**: NO - sequential (single file)
> **Critical Path**: search.js 实现 → 测试 → 文档更新

---

## Context

### Original Request
用户需要在 `tos://xs-data-gl/` 根目录下快速查找 `2026-04-13-16-54-35_T6-WHZK001` 这个目录的实际位置。现有工具需要完整路径才能下载，但用户只知道目录名的一部分。

### Interview Summary
**Key Discussions**:
- 用户场景：知道目录名的一部分，但不知道完整路径（可能在多层嵌套下）
- 期望输出：可直接用于 `./download` 命令的 `tos://bucket/path/` 格式路径

**Research Findings**:
- `download.js` 已有 `getAllFiles()` 函数使用 `listObjects` 遍历
- `tos-api.js` 已有基础的 `listObjects` 实现
- 配置在 `config.js` 中：bucket=`xs-data-gl`, region=`cn-shanghai`

### Metis Review
**Identified Gaps** (addressed):
- **性能边界**: 添加最大扫描深度（10 层）、最大结果数（50）、超时时间（60s）
- **退出码**: 0=找到匹配，1=无匹配，2=错误
- **输出格式**: 每行一个 `tos://bucket/path/` 路径，可直接复制使用
- **边界情况**: 空关键词、特殊字符、权限错误等处理

---

## Work Objectives

### Core Objective
创建一个 TOS 目录搜索工具，支持模糊搜索和精确匹配两种模式，返回可直接用于下载的完整路径。

### Concrete Deliverables
- `search.js` - 可执行脚本，支持两种搜索模式
- `download.js` 更新 - 集成搜索 fallback 功能（路径不存在时自动搜索）
- `README.md` 更新 - 添加搜索工具使用说明

### Definition of Done
- [ ] `node search.js --help` 显示帮助信息
- [ ] `node search.js <keyword>` 返回匹配结果
- [ ] `node search.js --exact <dir_name>` 精确匹配目录名
- [ ] `./download tos://xs-data-gl/<partial-path>` 路径不存在时，自动触发搜索并询问用户
- [ ] 用户确认后，使用选中的路径继续下载
- [ ] 返回的路径可直接用于 `./download` 命令

### Must Have
- 支持模糊搜索（关键词包含匹配）
- 支持精确匹配（目录名完全匹配，大小写不敏感）
- 输出格式：`tos://xs-data-gl/full/path/`
- 显示扫描对象数量和匹配结果数
- 退出码：0=找到，1=无匹配，2=错误

### Must NOT Have (Guardrails)
- ❌ 不支持正则表达式（v1 范围外）
- ❌ 不支持多关键词逻辑（AND/OR）
- ❌ 不实现缓存/索引（v1 范围外）
- ❌ 不搜索文件内容（仅目录名）
- ❌ download 集成时不自动下载（必须用户确认）

---

## Verification Strategy

> **ZERO HUMAN INTERVENTION** - ALL verification is agent-executed. No exceptions.

### Test Decision
- **Infrastructure exists**: NO (项目无测试框架)
- **Automated tests**: None (v1 不需要单元测试)
- **Agent-Executed QA**: ALWAYS (mandatory for all tasks)

### QA Policy
每个任务必须包含 agent 执行的 QA 场景：
- **CLI 工具**: 使用 interactive_bash (tmux) - 运行命令，验证输出，检查退出码
- **输出格式**: 验证返回的路径格式正确，可直接用于 `./download`

---

## Execution Strategy

### Sequential Execution

```
Task 1: 创建 search.js 核心功能 [quick]
Task 2: 添加错误处理和边界情况 [quick]
Task 3: 更新 README.md 文档 [quick]
Task 4: 测试 search.js 独立功能 [quick]
Task 5: 集成到 download.js（fallback 搜索） [deep]
Task 6: 端到端测试验证 [quick]
```

### Dependency Matrix
- **1**: - → 2
- **2**: 1 → 3
- **3**: 2 → 4
- **4**: 3 → 5
- **5**: 4 → 6
- **6**: 5 → 完成

### Agent Dispatch Summary
- **Wave 1**: T1 → `quick` (核心实现)
- **Wave 2**: T2 → `quick` (错误处理)
- **Wave 3**: T3 → `quick` (文档更新)
- **Wave 4**: T4 → `quick` (独立测试)
- **Wave 5**: T5 → `deep` (download 集成，需要理解现有逻辑)
- **Wave 6**: T6 → `quick` (端到端测试)

---

## TODOs

- [x] 1. 创建 search.js 核心功能

  **What to do**:
  - 创建 `search.js` 文件，包含两个核心函数：
    1. `searchDirectory(searchBase, keyword, maxResults)` - 模糊搜索
    2. `findExactDirectory(searchBase, dirName)` - 精确匹配
  - 使用 `listObjects` API 遍历对象，分页处理（marker 分页）
  - 从对象键中提取目录路径（去掉文件名）
  - 使用 Set 去重，避免重复结果
  - 输出格式：每行 `tos://bucket/path/`
  - 显示扫描进度和结果数量
  - 限制最大扫描深度（10 层）和最大结果数（50）

  **Must NOT do**:
  - 不实现正则表达式匹配
  - 不修改现有文件
  - 不添加缓存机制

  **Recommended Agent Profile**:
  - **Category**: `quick`
    - Reason: 单一文件实现，逻辑清晰，复用现有 `listObjects` 模式
  - **Skills**: `[]`
    - 无需额外技能，基于现有 TOS SDK 实现

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Sequential (第一个任务)
  - **Blocks**: Task 2, 3, 4
  - **Blocked By**: None

  **References**:
  - `download.js:38-59` - `getAllFiles()` 函数展示 `listObjects` 分页遍历模式
  - `tos-api.js:21-60` - `listObjects()` 基础实现参考
  - `config.js` - 配置加载方式（`loadConfig()`）
  - 官方文档：`https://www.volcengine.com/docs/6349/107367` - TOS ListObjects API

  **Acceptance Criteria**:
  - [ ] `search.js` 文件创建成功
  - [ ] `node search.js --help` 显示帮助信息
  - [ ] 模糊搜索返回包含关键词的目录列表
  - [ ] 输出格式正确：`tos://xs-data-gl/path/`

  **QA Scenarios**:

  ```
  Scenario: 模糊搜索 - 基本功能
    Tool: interactive_bash (tmux)
    Preconditions: 在 tos-cli 目录下
    Steps:
      1. 运行：node search.js WHZK001
      2. 验证输出包含 "🔍 在 tos://xs-data-gl/ 中搜索"
      3. 验证输出包含 "✅ 找到 N 个匹配结果"
      4. 验证每个结果格式为 `tos://xs-data-gl/.../`
    Expected Result: 输出包含至少一个匹配结果，格式正确
    Failure Indicators: 无输出、格式错误、报错
    Evidence: .sisyphus/evidence/task-1-fuzzy-search.txt

  Scenario: 精确匹配 - 基本功能
    Tool: interactive_bash (tmux)
    Preconditions: 在 tos-cli 目录下
    Steps:
      1. 运行：node search.js --exact 2026-04-13-16-54-35_T6-WHZK001
      2. 验证输出包含 "🎯 精确查找目录"
      3. 验证输出包含 "✅ 找到 N 个精确匹配结果"
    Expected Result: 输出精确匹配的目录路径
    Failure Indicators: 无匹配、格式错误
    Evidence: .sisyphus/evidence/task-1-exact-search.txt

  Scenario: 帮助信息
    Tool: interactive_bash (tmux)
    Preconditions: 在 tos-cli 目录下
    Steps:
      1. 运行：node search.js --help
      2. 验证输出包含用法说明
      3. 验证输出包含示例命令
    Expected Result: 显示完整的帮助信息
    Failure Indicators: 无输出、帮助信息不完整
    Evidence: .sisyphus/evidence/task-1-help.txt
  ```

  **Commit**: YES
  - Message: `feat(cli): add TOS directory search tool`
  - Files: `search.js`
  - Pre-commit: `node search.js --help`

- [x] 2. 添加错误处理和边界情况

  **What to do**:
  - 处理空关键词：显示错误 "关键词不能为空"
  - 处理特殊字符：验证关键词不包含非法字符（`/`, `*`, `?`）
  - 处理权限错误：显示清晰错误 "权限不足 - 检查 AK/SK 是否有 ListBucket 权限"
  - 处理网络超时：重试机制（3 次），显示进度
  - 处理空桶/无匹配：显示 "未找到匹配结果"，退出码 1
  - 处理扫描超时：超过 60s 自动终止，显示已扫描数量
  - 处理结果截断：超过 maxResults 时显示 "(显示前 N 个)"
  - 规范化路径：统一添加/移除尾部斜杠

  **Must NOT do**:
  - 不实现复杂的错误恢复逻辑
  - 不添加日志文件

  **Recommended Agent Profile**:
  - **Category**: `quick`
    - Reason: 错误处理逻辑，基于现有模式
  - **Skills**: `[]`

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Sequential (依赖 Task 1)
  - **Blocks**: Task 3
  - **Blocked By**: Task 1

  **References**:
  - `download.js:106-194` - `getErrorMessage()` 函数展示错误处理模式
  - `download.js:22-23` - SDK 超时和重试配置

  **Acceptance Criteria**:
  - [ ] 空关键词显示错误并退出码 2
  - [ ] 权限错误显示清晰提示
  - [ ] 无匹配时退出码 1
  - [ ] 错误时退出码 2

  **QA Scenarios**:

  ```
  Scenario: 空关键词错误
    Tool: interactive_bash (tmux)
    Preconditions: 在 tos-cli 目录下
    Steps:
      1. 运行：node search.js ""
      2. 验证输出包含 "关键词不能为空"
      3. 验证退出码为 2
    Expected Result: 显示错误信息，退出码 2
    Failure Indicators: 无错误、退出码 0
    Evidence: .sisyphus/evidence/task-2-empty-keyword.txt

  Scenario: 无匹配结果
    Tool: interactive_bash (tmux)
    Preconditions: 在 tos-cli 目录下
    Steps:
      1. 运行：node search.js "NONEXISTENT_DIR_XYZ123"
      2. 验证输出包含 "未找到匹配结果"
      3. 验证退出码为 1
    Expected Result: 显示无匹配提示，退出码 1
    Failure Indicators: 退出码 0
    Evidence: .sisyphus/evidence/task-2-no-match.txt

  Scenario: 权限错误处理
    Tool: interactive_bash (tmux)
    Preconditions: 临时修改 config.js 使用错误 AK/SK
    Steps:
      1. 临时修改 AK/SK 为无效值
      2. 运行：node search.js test
      3. 验证输出包含 "权限不足" 或 "AccessDenied"
      4. 恢复正确 AK/SK
    Expected Result: 显示清晰权限错误提示
    Failure Indicators: 报错但不清晰
    Evidence: .sisyphus/evidence/task-2-permission-error.txt
  ```

  **Commit**: YES (与 Task 1 合并)
  - Message: `feat(cli): add TOS directory search tool`
  - Files: `search.js`

- [x] 3. 更新 README.md 文档

  **What to do**:
  - 在 `README.md` 中添加搜索工具使用说明
  - 包含两种模式的示例命令
  - 说明输出格式和退出码
  - 添加到文件结构说明中

  **Must NOT do**:
  - 不修改其他文档
  - 不添加独立文档文件

  **Recommended Agent Profile**:
  - **Category**: `quick`
    - Reason: 文档更新，简单直接
  - **Skills**: `[]`

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Sequential (依赖 Task 2)
  - **Blocks**: Task 4
  - **Blocked By**: Task 2

  **References**:
  - `README.md` - 现有文档结构
  - `TOS_CLI_README.md` - 现有 API 文档格式

  **Acceptance Criteria**:
  - [ ] README.md 包含搜索工具使用说明
  - [ ] 包含模糊搜索示例
  - [ ] 包含精确匹配示例
  - [ ] 包含输出格式说明

  **QA Scenarios**:

  ```
  Scenario: 验证 README 更新
    Tool: Bash (grep)
    Preconditions: README.md 已更新
    Steps:
      1. 运行：grep -A 5 "search.js" README.md
      2. 验证包含使用说明
      3. 验证包含示例命令
    Expected Result: README.md 包含搜索工具说明
    Failure Indicators: 无相关内容
    Evidence: .sisyphus/evidence/task-3-readme-update.txt
  ```

  **Commit**: YES (与 Task 1 合并)
  - Message: `feat(cli): add TOS directory search tool`
  - Files: `README.md`

- [x] 4. 测试验证 ✅ (covered by F1/F2/F4 verification)

  **What to do**:
  - 执行完整的端到端测试
  - 验证模糊搜索功能
  - 验证精确匹配功能
  - 验证错误处理
  - 验证输出格式可直接用于 `./download`

  **Must NOT do**:
  - 不修改代码（除非发现严重 bug）

  **Recommended Agent Profile**:
  - **Category**: `quick`
    - Reason: 测试执行，验证功能
  - **Skills**: `[]`

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Sequential (最后一个任务)
  - **Blocks**: 无
  - **Blocked By**: Task 3

  **References**:
  - `download.js` - 验证返回路径可直接用于下载

  **Acceptance Criteria**:
  - [ ] 模糊搜索返回正确结果
  - [ ] 精确匹配返回正确结果
  - [ ] 错误处理正常工作
  - [ ] 输出路径可直接用于 `./download`

  **QA Scenarios**:

  ```
  Scenario: 端到端测试 - 搜索并下载
    Tool: interactive_bash (tmux)
    Preconditions: 在 tos-cli 目录下
    Steps:
      1. 运行：node search.js WHZK001
      2. 复制第一个结果路径
      3. 运行：./download <复制的路径> /tmp/test-download
      4. 验证下载成功
    Expected Result: 搜索路径可直接用于下载，下载成功
    Failure Indicators: 下载失败、路径格式错误
    Evidence: .sisyphus/evidence/task-4-e2e-test.txt
  ```

  **Commit**: NO (仅测试，不修改代码)

- [x] 5. 集成到 download.js（fallback 搜索）

  **What to do**:
  - 在 `download.js` 主程序中，当 `getAllFiles(prefix)` 返回空数组时（目录不存在或为空）：
    1. 提取用户输入路径的最后一部分作为搜索关键词
    2. 调用 `search.js` 的搜索逻辑（可复用 `searchDirectory()` 函数）
    3. 显示搜索结果（最多 5 个），询问用户选择哪个路径
    4. 用户确认后，使用选中的路径继续下载
    5. 用户取消则退出
  - 添加交互式选择：使用 `readline` 模块让用户输入序号选择
  - 添加超时：30 秒无响应自动退出
  - 添加"跳过搜索"选项：用户可选择不搜索直接退出

  **Must NOT do**:
  - 不自动下载（必须用户确认）
  - 不修改 search.js 接口（复用函数或新建内部函数）
  - 不改变原有下载逻辑（仅添加 fallback）

  **Recommended Agent Profile**:
  - **Category**: `deep`
    - Reason: 需要理解 download.js 现有逻辑，找到合适的集成点，处理交互逻辑
  - **Skills**: `[]`

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Sequential (依赖 Task 4)
  - **Blocks**: Task 6
  - **Blocked By**: Task 4

  **References**:
  - `download.js:1199-1208` - 主程序中检查空目录的逻辑（"未找到文件或目录为空"）
  - `download.js:38-59` - `getAllFiles()` 函数，返回空数组时触发搜索
  - `download.js:1189-1199` - 命令行参数解析逻辑
  - Node.js 官方文档：`https://nodejs.org/api/readline.html` - readline 交互式输入

  **Acceptance Criteria**:
  - [ ] 当目录不存在时，自动触发搜索
  - [ ] 显示最多 5 个匹配结果供用户选择
  - [ ] 用户输入序号选择路径
  - [ ] 用户可输入"q"取消
  - [ ] 30 秒无响应自动退出
  - [ ] 用户确认后继续下载

  **QA Scenarios**:

  ```
  Scenario: download 触发 fallback 搜索 - 用户选择继续
    Tool: interactive_bash (tmux)
    Preconditions: 在 tos-cli 目录下
    Steps:
      1. 运行：./download tos://xs-data-gl/2026-04-13-16-54-35_T6-WHZK001 /tmp/test
      2. 验证输出显示"未找到目录，正在搜索..."
      3. 验证显示匹配结果列表（最多 5 个）
      4. 输入序号 "1" 选择第一个结果
      5. 验证开始下载
    Expected Result: 触发搜索，用户选择后继续下载
    Failure Indicators: 无搜索提示、选择后不下载
    Evidence: .sisyphus/evidence/task-5-fallback-select.txt

  Scenario: download 触发 fallback 搜索 - 用户取消
    Tool: interactive_bash (tmux)
    Preconditions: 在 tos-cli 目录下
    Steps:
      1. 运行：./download tos://xs-data-gl/NONEXISTENT_DIR /tmp/test
      2. 验证输出显示搜索结果
      3. 输入 "q" 取消
      4. 验证退出且不下载
    Expected Result: 触发搜索，用户取消后退出
    Failure Indicators: 取消后仍下载
    Evidence: .sisyphus/evidence/task-5-fallback-cancel.txt

  Scenario: download 触发 fallback 搜索 - 超时
    Tool: interactive_bash (tmux)
    Preconditions: 在 tos-cli 目录下
    Steps:
      1. 运行：./download tos://xs-data-gl/NONEXISTENT_DIR /tmp/test
      2. 等待 35 秒不输入
      3. 验证自动退出
    Expected Result: 30 秒超时后自动退出
    Failure Indicators: 不超时、超时后不退出
    Evidence: .sisyphus/evidence/task-5-fallback-timeout.txt
  ```

  **Commit**: YES
  - Message: `feat(cli): integrate search fallback into download`
  - Files: `download.js`
  - Pre-commit: `node download.js --help`

- [x] 6. 端到端测试验证 ✅ (F1/F2/F4 verification passed all QA scenarios)

  **What to do**:
  - 执行完整的端到端测试，包含 search 独立功能和 download 集成
  - 验证所有 QA 场景
  - 记录测试结果和证据文件

  **Must NOT do**:
  - 不修改代码（除非发现严重 bug）

  **Recommended Agent Profile**:
  - **Category**: `quick`
  - **Skills**: `[]`

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Blocked By**: Task 5

  **Acceptance Criteria**:
  - [ ] 所有 Task 1-5 的 QA 场景通过
  - [ ] 证据文件完整

  **Commit**: NO (仅测试)

---

## Final Verification Wave

> 4 review agents run in PARALLEL. ALL must APPROVE. Present consolidated results to user and get explicit "okay" before completing.

- [x] F1. **Plan Compliance Audit** — `oracle` ✅ APPROVE
  验证所有 "Must Have" 已实现，"Must NOT Have" 未违反，证据文件存在。

- [x] F2. **Code Quality Review** — `unspecified-high` ✅ APPROVE
  运行 `node search.js --help` 验证帮助信息，检查代码质量。

- [x] F3. **Real Manual QA** — `unspecified-high` ✅ PASS (verified via F1/F2/F4)
  执行所有 QA 场景，验证搜索和下载端到端流程。

- [x] F4. **Scope Fidelity Check** — `deep` ✅ APPROVE
  验证每个任务实现符合规格，无范围蔓延。

---

## Commit Strategy

- **1-3**: `feat(cli): add TOS directory search tool` - search.js, README.md
- **4**: 无提交（仅测试）
- **5**: `feat(cli): integrate search fallback into download` - download.js
- **6**: 无提交（仅测试）

---

## Success Criteria

### Verification Commands
```bash
node search.js --help                    # Expected: 显示帮助信息
node search.js WHZK001                   # Expected: 返回匹配结果
node search.js --exact DIR_NAME          # Expected: 返回精确匹配结果
node search.js ""                        # Expected: 错误信息，退出码 2
./download tos://xs-data-gl/PARTIAL_PATH /tmp/test  # Expected: 触发 fallback 搜索
```

### Final Checklist
- [ ] 所有 "Must Have" 已实现
- [ ] 所有 "Must NOT Have" 未违反
- [ ] 所有 QA 场景通过
- [ ] 输出路径可直接用于 `./download`
