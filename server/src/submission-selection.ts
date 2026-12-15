/** 看板、成绩导出、巩固练习与前后测共用同一组有效答卷。 */
import type { Db } from "./db/index.ts";
import { listSubmissionIdentities, type SubmissionIdentityRecord } from "./db/classroom.ts";
import { listSubmissionsByVersion, type SubmissionRow } from "./db/submissions.ts";

interface SubmissionSelection {
  readonly rows: readonly SubmissionRow[];
  readonly effectiveRows: readonly SubmissionRow[];
  readonly identityBySubmission: ReadonlyMap<string, SubmissionIdentityRecord>;
  readonly isLatest: (row: SubmissionRow) => boolean;
}

/** 同版保留全部匿名答卷，每位名单成员只取最后提交的一份。历史记录仍供教师查阅。 */
export function submissionsForAnalysis(db: Db, formId: string, versionId: string): SubmissionSelection {
  const rows = listSubmissionsByVersion(db, formId, versionId);
  const identities = listSubmissionIdentities(db, formId, versionId);
  const identityBySubmission = new Map(identities.map(item => [item.submissionId, item]));
  if (identities.length === 0) {
    return { rows, effectiveRows: rows, identityBySubmission, isLatest: () => true };
  }
  // 数据库按提交时间、同一毫秒内的写入顺序返回。随机提交编号不能代表先后。
  const latestByEntry = new Map<string, string>();
  for (const row of rows) {
    const identity = identityBySubmission.get(row.id);
    if (identity) latestByEntry.set(identity.rosterEntryId, row.id);
  }
  const isLatest = (row: SubmissionRow): boolean => {
    const identity = identityBySubmission.get(row.id);
    return !identity || latestByEntry.get(identity.rosterEntryId) === row.id;
  };
  return { rows, effectiveRows: rows.filter(isLatest), identityBySubmission, isLatest };
}
