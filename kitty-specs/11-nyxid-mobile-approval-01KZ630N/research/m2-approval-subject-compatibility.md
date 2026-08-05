# M2 Approval Subject Compatibility / M2 审批对象兼容性

## Decision / 决策

Mission 11 must define the approval provider around a typed `ApprovalSubject`, not directly around `tx_intent` or a `prepareId`. Current public write behavior remains unchanged: every Mission 11 approval uses `TX_INTENT` and `subjectId=prepareId`; `authorizationHash` binds the subject, operation, immutable payload hash, projector version, and projection hash.

Mission 11 的 approval provider 必须围绕 typed `ApprovalSubject` 定义，而不是直接写死 `tx_intent` 或 `prepareId`。当前公开写入行为完全不变：Mission 11 的每条审批均使用 `TX_INTENT` 且 `subjectId=prepareId`；`authorizationHash` 绑定 subject、operation、immutable payload hash、projector version 与 projection hash。

The closed union reserves `WORKFLOW_MANIFEST` for a separately governed M2 mission. Mission 11 does not create, persist as an active authorization target, project, approve, or execute that kind. Until the M2 persistence and projector are installed, it fails closed with `APPROVAL_SUBJECT_UNSUPPORTED`.

Closed union 为独立治理的 M2 mission 预留 `WORKFLOW_MANIFEST`。Mission 11 不会创建、持久化为有效授权目标、投影、批准或执行该类型；在 M2 persistence 与 projector 安装前，统一以 `APPROVAL_SUBJECT_UNSUPPORTED` fail closed。

## Why / 原因

Using the first child intent or a synthetic intent as a workflow approval target would misrepresent authorization, expiry, projection, and recovery correlation. Building a second workflow-specific approval pipeline would duplicate provider state, Mobile delivery, polling, ambiguity recovery, and audit behavior.

把第一个 child intent 或 synthetic intent 作为 workflow 审批目标，会错误表达授权范围、expiry、projection 与恢复关联；另建 workflow 专用审批链路则会复制 provider state、Mobile delivery、polling、ambiguity recovery 与 audit 行为。

The typed subject keeps one approval control plane while preserving the existing transaction API. M2 can later add an immutable parent Manifest and child membership while reusing the same Local/NyxID provider boundary and the existing child dispatch journal.

Typed subject 让系统保留单一审批控制面，同时保持现有交易 API。M2 后续只需增加 immutable parent Manifest 与 child membership，即可复用同一 Local/NyxID provider boundary 和现有 child dispatch journal。

## Mission 11 Boundary / Mission 11 边界

- `ApprovalSubject` is a closed union: `TX_INTENT | WORKFLOW_MANIFEST`.
- `external_approval_deliveries` persists `subject_type`, `subject_id`, and `authorization_hash`.
- Mission 11 enforces `TX_INTENT`, `subject_id=tx_intent_id=tool_call_id`, and a recomputable canonical approval binding hash.
- Existing send bodies remain exactly `{prepareId}` and existing operation IDs remain unchanged.
- `approval_events.tx_intent_id` remains authoritative and non-null in Mission 11; no table rebuild is introduced here.
- Mission 13 owns the migration and authorization rules required to activate `WORKFLOW_MANIFEST` subjects.

## M2 Consequence / M2 后续约束

The initial M2 slice should use one immutable parent Manifest, one owner approval, and one or two exact child intents. It should reuse `tx_dispatches`, the encrypted signed journal, and the chain poller. Dynamic branching, standing grants, arbitrary calldata, automatic compensation, and silent quote/route refresh remain out of scope.

M2 首期应采用一个 immutable parent Manifest、一次 owner approval、一个或两个 exact child intents，并复用 `tx_dispatches`、加密 signed journal 与 chain poller。动态分支、standing grant、任意 calldata、自动补偿以及静默刷新 quote/route 继续排除。

## Verification / 验证

- Contract tests prove `TX_INTENT` maps exactly to the original `prepareId` and payload hash.
- Unknown or unsupported subject kinds cannot create an external request or authorize send.
- Recovery matches exact owner, subject ID, tool name, authorization/projection binding, and expiry.
- No public Mission 11 request schema, send schema, route, or catalog operation changes.
