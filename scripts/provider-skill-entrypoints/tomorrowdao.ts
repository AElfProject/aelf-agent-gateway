import {
  daoProposalMyInfo,
  discussionList
} from "../../node_modules/@tomorrowdao/agent-skills/src/domains/dao.ts";
import {
  networkProposalGet,
  networkProposalsList
} from "../../node_modules/@tomorrowdao/agent-skills/src/domains/network.ts";
import {
  runWithTomorrowDaoReadContext,
  type TomorrowDaoReadContext
} from "gateway:tomorrowdao-read-runtime";

export function listTomorrowDaoNetworkProposals(
  context: TomorrowDaoReadContext,
  params: Parameters<typeof networkProposalsList>[0]
) {
  return runWithTomorrowDaoReadContext(context, () => networkProposalsList(params));
}

export function getTomorrowDaoNetworkProposal(
  context: TomorrowDaoReadContext,
  params: Parameters<typeof networkProposalGet>[0]
) {
  return runWithTomorrowDaoReadContext(context, () => networkProposalGet(params));
}

export function getTomorrowDaoProposalContext(
  context: TomorrowDaoReadContext,
  params: Parameters<typeof daoProposalMyInfo>[0]
) {
  return runWithTomorrowDaoReadContext(context, () => daoProposalMyInfo(params));
}

export function listTomorrowDaoProposalDiscussions(
  context: TomorrowDaoReadContext,
  params: Parameters<typeof discussionList>[0]
) {
  return runWithTomorrowDaoReadContext(context, () => discussionList(params));
}
