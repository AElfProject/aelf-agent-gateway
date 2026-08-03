#!/usr/bin/env bash

set -u
set -o pipefail

SERVICE="aelf-wallet-gateway"
WALLET_ID=""
CHAIN_ID="tDVV"
SKIP_ADMIN=false
PASS_COUNT=0
WARN_COUNT=0
FAIL_COUNT=0
JSON_RESULT=""

usage() {
  cat <<'EOF'
Usage: scripts/nyxid-remote-doctor.sh [options]

Read-only acceptance checks for a NyxID-routed aelf Wallet Gateway.
This command never creates wallets, approves requests, signs, or sends transactions.

Options:
  --service <slug>     NyxID service slug (default: aelf-wallet-gateway)
  --wallet-id <id>     Also check an owned wallet balance without printing it
  --chain-id <id>      AELF or tDVV for --wallet-id (default: tDVV)
  --skip-admin         Warn instead of fail when operator readiness is forbidden
  -h, --help           Show this help
EOF
}

pass() {
  PASS_COUNT=$((PASS_COUNT + 1))
  printf '[PASS] %s\n' "$1"
}

warn() {
  WARN_COUNT=$((WARN_COUNT + 1))
  printf '[WARN] %s\n' "$1"
}

fail() {
  FAIL_COUNT=$((FAIL_COUNT + 1))
  printf '[FAIL] %s\n' "$1"
}

capture_json() {
  local attempt
  local output

  for attempt in 1 2 3; do
    if output=$("$@" 2>/dev/null) \
      && jq -e . >/dev/null 2>&1 <<<"$output" \
      && ! jq -e 'type == "object" and .error? == "cli_error"' \
        >/dev/null 2>&1 <<<"$output"; then
      JSON_RESULT="$output"
      return 0
    fi

    if ((attempt < 3)); then
      sleep 1
    fi
  done

  JSON_RESULT=""
  return 1
}

while (($# > 0)); do
  case "$1" in
    --service)
      if (($# < 2)); then
        printf 'Missing value for --service\n' >&2
        exit 2
      fi
      SERVICE="$2"
      shift 2
      ;;
    --wallet-id)
      if (($# < 2)); then
        printf 'Missing value for --wallet-id\n' >&2
        exit 2
      fi
      WALLET_ID="$2"
      shift 2
      ;;
    --chain-id)
      if (($# < 2)); then
        printf 'Missing value for --chain-id\n' >&2
        exit 2
      fi
      CHAIN_ID="$2"
      shift 2
      ;;
    --skip-admin)
      SKIP_ADMIN=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      printf 'Unknown option: %s\n' "$1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ ! "$SERVICE" =~ ^[A-Za-z0-9._-]+$ ]]; then
  printf 'Invalid service slug\n' >&2
  exit 2
fi

if [[ "$CHAIN_ID" != "AELF" && "$CHAIN_ID" != "tDVV" ]]; then
  printf 'Invalid chain id: expected AELF or tDVV\n' >&2
  exit 2
fi

if [[ -n "$WALLET_ID" && ! "$WALLET_ID" =~ ^[A-Za-z0-9_-]+$ ]]; then
  printf 'Invalid wallet id\n' >&2
  exit 2
fi

printf 'NyxID remote doctor: %s\n' "$SERVICE"
printf 'Mode: read-only (no wallet mutation or transaction submission)\n\n'

if ! command -v nyxid >/dev/null 2>&1; then
  fail 'nyxid CLI is not installed or not on PATH'
  printf '\nSummary: %d passed, %d warnings, %d failed\n' "$PASS_COUNT" "$WARN_COUNT" "$FAIL_COUNT"
  exit 1
fi
pass "nyxid CLI available ($(nyxid --version 2>/dev/null | head -n 1))"

if ! command -v jq >/dev/null 2>&1; then
  fail 'jq is not installed or not on PATH'
  printf '\nSummary: %d passed, %d warnings, %d failed\n' "$PASS_COUNT" "$WARN_COUNT" "$FAIL_COUNT"
  exit 1
fi
pass 'jq available'

if capture_json nyxid whoami --output json \
  && jq -e '.id | type == "string" and length > 0' >/dev/null <<<"$JSON_RESULT" \
  && jq -e '.is_active == true' >/dev/null <<<"$JSON_RESULT"; then
  pass 'NyxID login active (identity redacted)'
else
  fail 'NyxID login unavailable; run nyxid login'
fi

if capture_json nyxid proxy discover --output json \
  && jq -e --arg service "$SERVICE" \
    '.. | objects | select(.slug? == $service)' >/dev/null <<<"$JSON_RESULT"; then
  pass 'service discovered through NyxID'
else
  fail 'service is not discoverable for this NyxID account'
fi

if capture_json nyxid proxy request "$SERVICE" health --output json \
  && jq -e '.ok == true and .status == "ok"' >/dev/null <<<"$JSON_RESULT"; then
  pass 'Credential Node route and Gateway health ready'
else
  fail 'Gateway health did not succeed through NyxID'
fi

EXPECTED_OPERATIONS_JSON=$(jq -Rsc 'split("\n") | map(select(length > 0)) | sort' <<'EOF'
createAelfWallet
decideAelfApproval
exportAelfAuditEvents
getAelfApproval
getAelfBalance
getAelfCaAuthorizationStatus
getAelfChains
getAelfGatewayHealth
getAelfOperatorReadiness
getAelfPortfolio
getAelfTokenList
getAelfTransactionResult
getAelfWallet
getAelfWalletProvisioning
getAelfscanAddressDetail
getAelfscanBlockDetail
getAelfscanNftDetail
getAelfscanStatistics
getAelfscanTokenDetail
getAelfscanTransactionDetail
listAelfAuditEvents
listAelfGatewayMetrics
listAelfWallets
listAelfscanContractEvents
prepareAelfCaRecover
prepareAelfContractWrite
prepareAelfGuardianMutation
prepareAelfTransfer
searchAelfscan
sendAelfCaChallenge
sendAelfCaRecover
sendAelfContractWrite
sendAelfGuardianMutation
sendAelfTransfer
setAelfActiveWallet
startAelfCaAuthorization
submitAelfCaGuardianProof
viewAelfContract
EOF
)

if capture_json nyxid proxy request "$SERVICE" openapi.json --output json; then
  ACTUAL_OPERATIONS_JSON=$(jq -c \
    '[.paths | to_entries[] | .value | to_entries[] | .value.operationId? // empty] | sort' \
    <<<"$JSON_RESULT" 2>/dev/null || printf '[]')

  if jq -en \
    --argjson expected "$EXPECTED_OPERATIONS_JSON" \
    --argjson actual "$ACTUAL_OPERATIONS_JSON" \
    '$expected == $actual' >/dev/null; then
    pass 'OpenAPI exact catalog is 38/38'
  else
    fail 'OpenAPI operation catalog differs from the approved 38 operations'
  fi
else
  fail 'OpenAPI document is unavailable through NyxID'
fi

if capture_json nyxid proxy request "$SERVICE" chains --output json \
  && jq -e '
    .ok == true
    and ([.chains[] | select(.chainId == "AELF" and .enabled == true)] | length == 1)
    and ([.chains[] | select(.chainId == "tDVV" and .enabled == true)] | length == 1)
  ' >/dev/null <<<"$JSON_RESULT"; then
  pass 'AELF and tDVV chain catalog enabled'
else
  fail 'AELF/tDVV chain catalog is incomplete'
fi

if capture_json nyxid proxy request "$SERVICE" admin/operator-readiness --output json; then
  if jq -e '
    .ok == true
    and .status == "ready"
    and .writeMode.mode == "enabled"
    and .writeMode.status == "ready"
    and .identity.mode == "jwt"
    and .identity.jwksConfigured == true
    and .identity.status == "ready"
    and .worker.enabled == true
    and .worker.healthy == true
    and .worker.status == "ready"
    and .eoa.providerMode == "real"
    and .eoa.status == "ready"
    and .nodes.mode == "strict"
    and .nodes.status == "ready"
    and .nodes.chains.AELF.status == "ready"
    and .nodes.chains.tDVV.status == "ready"
    and .aelfscan.runtimeMode == "official-sdk"
    and .aelfscan.status == "ready"
    and .dispatch.reconcilerEnabled == true
    and .dispatch.unknownCount == 0
    and .dispatch.status == "ready"
    and .storage.backend == "postgres"
    and .storage.ready == true
    and .storage.migrationStatus == "current"
    and .poller.enabled == true
    and .poller.status == "ready"
    and .catalog.status == "ready"
    and .catalog.requiredOperationCount == 38
  ' >/dev/null <<<"$JSON_RESULT"; then
    pass 'operator readiness: JWT, worker, EOA, Postgres, providers and dispatch ready'
  elif [[ "$SKIP_ADMIN" == "true" ]] \
    && jq -e '.ok == false and .error.code == "FORBIDDEN"' >/dev/null <<<"$JSON_RESULT"; then
    warn 'operator readiness skipped because this identity is not an admin'
  else
    fail 'operator readiness is not fully ready'
  fi
else
  fail 'operator readiness request failed'
fi

if capture_json nyxid proxy request "$SERVICE" 'explorer/statistics?chainId=tDVV' --output json \
  && jq -e '.ok == true and .chainId == "tDVV" and (.statistics | type == "object")' \
    >/dev/null <<<"$JSON_RESULT"; then
  pass 'AelfScan tDVV read provider ready'
else
  fail 'AelfScan tDVV statistics read failed'
fi

if capture_json nyxid proxy request "$SERVICE" wallets --output json \
  && jq -e 'type == "array"' >/dev/null <<<"$JSON_RESULT"; then
  if jq -e '
    [.. | objects | keys_unsorted[] | ascii_downcase]
    | any(
      . == "privatekey"
      or . == "mnemonic"
      or . == "password"
      or . == "keystore"
      or . == "rawtransaction"
      or . == "signedtransaction"
      or . == "verificationcode"
      or . == "guardianproof"
    )
    | not
  ' >/dev/null <<<"$JSON_RESULT"; then
    pass 'wallet metadata list readable with no forbidden secret fields'
  else
    fail 'wallet metadata response contains a forbidden secret field'
  fi
else
  fail 'wallet metadata list is not readable'
fi

if [[ -n "$WALLET_ID" ]]; then
  BALANCE_PATH="balances?walletId=${WALLET_ID}&chainId=${CHAIN_ID}&symbol=ELF"
  if capture_json nyxid proxy request "$SERVICE" "$BALANCE_PATH" --output json \
    && jq -e --arg chain "$CHAIN_ID" \
      '.chainId == $chain and .symbol == "ELF" and (.amount | type == "string")' \
      >/dev/null <<<"$JSON_RESULT"; then
    pass "owned wallet balance readable on ${CHAIN_ID} (value redacted)"
  else
    fail "owned wallet balance read failed on ${CHAIN_ID}"
  fi
fi

printf '\nSummary: %d passed, %d warnings, %d failed\n' "$PASS_COUNT" "$WARN_COUNT" "$FAIL_COUNT"

if ((FAIL_COUNT > 0)); then
  exit 1
fi

exit 0
