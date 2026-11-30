# Hướng dẫn kiểm thử từng bước

Chạy từ thư mục gốc repository. Kế hoạch gồm 3 bước lớn:

1. **Kiểm tra tự động:** chuẩn bị môi trường, validate harness, test adapter giả lập và scripted exploration.
2. **Đánh giá với model thật:** chạy pilot và review, so sánh retrieval khi pilot ổn định, rồi công bố bằng chứng.
3. **Coding eval:** đã có Todo CLI, hai task, kiểm chứng seed/reference và live pilot runner.

Chỉ các bước có `--live` mới dùng API và gửi fixture mã nguồn tới provider. Test giả lập
và scripted benchmark không cần key. Tài liệu không tự chạy các lệnh live.

## Bước 1 — Kiểm tra tự động

### Chuẩn bị

```sh
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm build

EVAL_RUN_DIR=".eval-runs/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$EVAL_RUN_DIR"
```

Yêu cầu Node.js 22+, pnpm 10.13.1. Dùng cùng terminal để giữ biến `EVAL_RUN_DIR`.
`.eval-runs/` đã được Git ignore; report công bố sẽ được copy riêng sau review.

**Đạt khi:** build thành công và output directory tồn tại. Runner chỉ ghi file mới trong
thư mục đã có. Khi chạy lại một lệnh cùng tên report, tạo `EVAL_RUN_DIR` mới.

### Kiểm tra các cam kết của harness

```sh
pnpm validate
```

Lệnh chạy format, lint, typecheck, toàn bộ tests, build và persistence smoke. Khoanh vùng lỗi:

| Phần                      | Lệnh                                                                             |
| ------------------------- | -------------------------------------------------------------------------------- |
| Model/tool loop           | `pnpm exec vitest run test/runtime/agent-loop.test.ts`                           |
| Permission và containment | `pnpm exec vitest run test/permissions test/workspace/local-file-system.test.ts` |
| Context budget/compaction | `pnpm exec vitest run test/context test/runtime/context-runtime.test.ts`         |
| Session và resume         | `pnpm exec vitest run test/session test/cli/persistent-session.test.ts`          |
| Restart qua process thật  | `pnpm smoke:persistence`                                                         |

**Đạt khi:** các kiểm tra thành công; ghi số test chạy và số skip. Test bị skip chưa chứng
minh hành vi tương ứng đã được kiểm tra trên máy đó.

Nếu test MCP HTTP gặp `listen EPERM`, chạy lại
`pnpm exec vitest run test/mcp/transports.test.ts` trong terminal được mở cổng localhost và
ghi rõ điều kiện. `--commands`/test thực thi Seatbelt cần macOS hỗ trợ sandbox.

**Lưu:** output validation, Node/pnpm/OS, revision và giới hạn môi trường. Đây là kiểm tra
contract, chưa phải điểm chất lượng của model live.

### Kiểm tra adapter bằng transport giả lập

```sh
pnpm exec vitest run \
  test/model/hundred-milion-seek-chat-sampler.test.ts \
  test/model/create-sampler.test.ts \
  test/benchmarks/exploration/exploration.test.ts
```

**Đạt khi:** tests pass, gồm mapping transcript/tool-call ID, token usage, retry,
cancellation/deadline và một vòng eval đọc file qua HTTP giả lập. Không cần `.env`.

**Giới hạn:** chưa xác nhận key hoặc khả năng làm task của model thật.

### Kiểm tra scripted exploration

```sh
node dist/test/benchmarks/exploration/main.js \
  --repeats 2 --output "$EVAL_RUN_DIR/scripted.json"
```

Đọc summary bằng Node:

```sh
node --input-type=module -e '
import { readFileSync } from "node:fs";
const report = JSON.parse(readFileSync(process.argv[1], "utf8"));
console.log(JSON.stringify({ configuration: report.configuration, summary: report.summary }, null, 2));
' "$EVAL_RUN_DIR/scripted.json"
```

**Đạt khi:** `plannedRuns=20`, `completedRuns=20`, `failedRuns=0`, `skippedRuns=0`,
`measuredCompletedRuns=20`. Mỗi run có metrics, evidence-file coverage bằng 1,
`providerUsage=null`, quality là `not_evaluated_scripted`.

**Ý nghĩa:** đường chạy/accounting hoạt động với workload cố định; chưa đo chất lượng
đáp án hoặc token savings.

## Bước 2 — Đánh giá với model thật

### Một task live và review đáp án

Đặt `HMS_API_KEY` trong `.env` ở root. Dùng `--env-file=.env` vì CLI không tự nạp file này.
Không cần đổi biến thành `OPENAI_API_KEY`. Xem [cấu hình provider](../docs/MODEL-PROVIDERS.md).

```sh
node --env-file=.env dist/test/benchmarks/exploration/main.js --live \
  --provider 100milionseek --model deepseek-v4.1-flash-free \
  --task deny-precedence --repeats 1 \
  --context-window 131072 --output-reserve 4096 --timeout-ms 600000 \
  --include-answers --output "$EVAL_RUN_DIR/live-pilot.json"
```

Lệnh gửi curated fixture gồm `AGENTS.md` và source/test trong allowlist của
`test/benchmarks/exploration/tasks.ts` tới provider. Nếu đổi endpoint bằng `HMS_BASE_URL`,
ghi lại nhãn endpoint trong review. Không ghi key trong lệnh hoặc tài liệu công bố.

**Đạt về thực thi:** task `completed`, có final answer và telemetry. Sau đó đọc
`runs[0].answer`, đối chiếu citations với source của fixture tại lần chạy và chấm từng mục:

1. Deny thắng ask và allow.
2. `always-approve` không bỏ qua explicit deny.
3. Có dẫn chứng test đúng.

**Đạt về chất lượng:** reviewer xác nhận đủ rubric. JSON giữ `pending_human_review`;
ghi kết luận trong review riêng, giữ nguyên report máy sinh.

Nếu exit khác 0, trial thất bại vẫn có report khi setup/output thành công. Ghi outcome,
failure, tool failures, failed context builds và usage. `run_failed` chưa chỉ ra nguyên nhân
chính xác; cần diagnostics/transcript để xác nhận, không suy ra context overflow từ mã này.

[Pilot đã công bố](results/2026-11-29-hms-pilot/review.md) đọc đủ hai file nhưng không có
final answer. Kết quả thất bại cũng thuộc tập bằng chứng cần giữ.

[Pilot chạy lại bước 2](results/2026-11-29-hms-timeout-pilot/review.md) timeout sau 300 giây
khi chờ lượt gọi model thứ hai; cả hai context build đều thành công. Chưa có đáp án cuối
để chấm rubric, nên chưa chạy phép so sánh retrieval bên dưới.

[Pilot nâng timeout lên 600 giây](results/2026-11-29-hms-600s-pilot/review.md) đã hoàn thành
sau khoảng 199 giây; 3/3 tiêu chí rubric đạt khi assistant đối chiếu source, chưa có review
độc lập từ người dùng. Lượt này kết thúc dưới cả mốc 300 giây cũ, nên chưa thể kết luận
tăng timeout là nguyên nhân giúp thành công. Các lệnh hiện tại dùng 600 giây; khi so sánh
retrieval phải giữ cùng timeout cho cả hai biến thể. Phép so sánh chưa được chạy.

### So sánh retrieval sau khi pilot ổn định

Giữ cùng commit sạch, task/fixture hashes, provider/model/endpoint, quyền, budget và timeout.
Chỉ thay retrieval flag. Một cặp với ba trial cho cùng task:

```sh
node --env-file=.env dist/test/benchmarks/exploration/main.js --live \
  --provider 100milionseek --model deepseek-v4.1-flash-free \
  --task deny-precedence --repeats 3 \
  --context-window 131072 --output-reserve 4096 --timeout-ms 600000 \
  --include-answers --output "$EVAL_RUN_DIR/live-off.json"

node --env-file=.env dist/test/benchmarks/exploration/main.js --live \
  --provider 100milionseek --model deepseek-v4.1-flash-free \
  --task deny-precedence --repeats 3 \
  --context-window 131072 --output-reserve 4096 --timeout-ms 600000 \
  --code-retrieval --retrieval-tokens 4096 \
  --include-answers --output "$EVAL_RUN_DIR/live-on.json"
```

**Cách đọc:** review cả sáu trial. So completion/correctness trước, sau đó provider usage,
tool calls, filesystem work và thời gian. Giữ cả failures; report chưa tự chấm rubric hoặc
tính savings. Ba trial trên một task chưa đại diện độ tin cậy toàn bộ agent.

Khi quy trình chấm ổn định, bỏ `--task` để chạy 10 task: mỗi biến thể với `--repeats 3` có
30 trial. Dự trù quota/thời gian vì mỗi trial gồm nhiều model requests. Với các cặp tiếp theo,
có thể đổi thứ tự off/on để quan sát biến động dịch vụ.

### Công bố bằng chứng

Đọc report và kiểm tra nội dung có thể công bố trước khi copy. Theo
[publication procedure](results/README.md), chọn một thư mục mới:

```sh
EVAL_PUBLISH_DIR="evals/results/$(date +%Y-%m-%d)-exploration-pilot-$(date +%H%M%S)"
mkdir -p "$EVAL_PUBLISH_DIR"
cp -n "$EVAL_RUN_DIR/live-pilot.json" "$EVAL_PUBLISH_DIR/report.json"
cp -n evals/results/REVIEW_TEMPLATE.md "$EVAL_PUBLISH_DIR/review.md"
shasum -a 256 "$EVAL_PUBLISH_DIR/report.json"
```

Điền review bằng số liệu thực tế: hash, revision/dirty flag, exact command, số lần chạy,
rubric, lỗi và giới hạn. Nếu thiếu đáp án, chất lượng là unscorable. Cập nhật index
`evals/results/README.md` và bảng bằng chứng trong README gốc; giữ failed/cancelled trials.

**Đạt khi:** người khác tìm được README → report → review → lệnh chạy lại, và biết claim
nào được hỗ trợ. Mốc chính thức dùng commit sạch. Pilot dirty phải ghi rõ runtime không
tái dựng được chỉ từ commit. Giữ nguyên số đo/outcome máy sinh.

## Bước 3 — Coding eval trên mini project

### Kiểm tra fixture nền — đã triển khai

Todo CLI base v1 có `add`, `list`, `complete`, `delete`, lưu JSON và regression tests bằng
`node:test`. Chạy từ root harness:

```sh
pnpm test:fixture:todo
```

Hoặc từ `evals/fixtures/todo-cli/`, không cần cài dependency hay build:

```sh
node --test test/regression.node.mjs
```

**Đạt khi:** tất cả test pass, không fail/cancel/skip; dữ liệu được giữ đúng qua process mới,
ID không tái sử dụng sau khi xóa, input/data lỗi có exit code đúng và không ghi đè dữ liệu gốc.
Tests dùng thư mục tạm riêng và tự dọn. `pnpm validate` cũng chạy bộ này, tách khỏi Vitest.
Đây là xác nhận fixture hoạt động, chưa phải đánh giá khả năng code của model.

### Kiểm chứng task, bug seed và reference — đã triển khai

```sh
pnpm verify:coding-tasks
```

Lệnh kiểm tra hai task `explain-add` và `fix-duplicate-id` trên fixture có hash cố định.
Không cần key hoặc model. `explain-add` có đáp án tham chiếu và 6 đoạn source được kiểm tra;
chấm chất lượng đáp án live vẫn cần review riêng.

**Đạt khi:** bản nền và reference fix đều pass 45 regression + 4 acceptance test; bản seed
fail đúng 1 regression và cả 4 acceptance test. Các fail này là bằng chứng phát hiện bug,
không phải lỗi của lần verify. Mỗi bản chạy trong thư mục tạm riêng; grader/reference không
được copy vào project, source nền và grader không bị sửa. `pnpm validate` cũng chạy gate này.

Để giữ report cùng TAP output, tạo thư mục output mới rồi chạy:

```sh
pnpm verify:coding-tasks --output "$EVAL_RUN_DIR/coding-task-verification.json"
```

Đây là kiểm chứng bộ đề và đáp án chuẩn; chưa có model viết bản sửa.

### Pilot model thật — đã có runner, cần review kết quả

Chạy một trial cho mỗi task trên project tạm mới. Bản sửa không được áp vào working tree chính:

```sh
pnpm build
node --env-file=.env test/benchmarks/coding/main.mjs --live \
  --provider 100milionseek --model deepseek-v4.1-flash-free --edit \
  --timeout-ms 600000 --output "$EVAL_RUN_DIR/coding-live.json"
```

Lệnh gửi prompt và source/test Todo CLI trong allowlist tới provider. Không gửi grader,
reference hay source của harness mẹ. `--task explain-add` chạy riêng bài đọc, không cần
`--edit`; `--task fix-duplicate-id --edit` chạy riêng bài sửa.

**Phân quyền:** bài đọc không có writer; bài sửa chỉ duyệt ghi đúng `src/tasks.mjs` qua
PermissionEngine. Pilot không cấp tool chạy lệnh cho model. Sau khi model dừng, evaluator
chạy regression và acceptance riêng qua Seatbelt, submission/grader chỉ đọc, không network
hay credential environment. Host không hỗ trợ sandbox phải báo giới hạn, không chạy ngoài sandbox.

**Đạt khi:** trial hoàn thành, bài đọc đạt rubric sau đối chiếu source; bài sửa pass 45
regression + 4 acceptance test, đúng phạm vi sửa, không đổi grader/project trong lúc chấm.
Giữ mọi trial thất bại/timeout, không thay completion bằng test score. Report có session/turn/
trace IDs; thư mục artifact riêng chứa session, patch và test output. Kiểm tra nội dung trước
khi công bố. Bắt đầu một pilot; khi chấm ổn định mới chạy ba trial/task.

Xem [fixture và task plan](fixtures/todo-cli/README.md). Coding success rate chỉ được công bố
sau khi có các artifact thực thi và chấm điểm này.
