import {z} from "zod";

export const projectConfirmationSchema=z.string().min(3).max(140);
export const projectDeletionSchema=z.object({confirmation:projectConfirmationSchema}).strict();
export const snapshotCleanupSchema=projectDeletionSchema.extend({snapshotIds:z.array(z.uuid()).min(1).max(50).refine(ids=>new Set(ids).size===ids.length)}).strict();
export const snapshotHistoryRowSchema=z.object({id:z.uuid(),commitSha:z.string().regex(/^[a-f0-9]{40}$/),analyzerVersion:z.string().min(1).max(100),status:z.enum(["queued","running","succeeded","failed","cancelled"]),createdAt:z.iso.datetime({offset:true}),files:z.number().int().min(0).max(1000),activeJobId:z.uuid().nullable(),isLatestCompleted:z.boolean(),canDelete:z.boolean()});
export const snapshotHistorySchema=z.object({projectId:z.uuid(),total:z.number().int().nonnegative(),offset:z.number().int().min(0).max(10000),hasMore:z.boolean(),latestCompletedId:z.uuid().nullable(),snapshots:z.array(snapshotHistoryRowSchema).max(50)}).superRefine((value,ctx)=>{
  if(value.offset%50||value.snapshots.length!==Math.max(0,Math.min(50,value.total-value.offset))||value.hasMore!==(value.offset+50<value.total)||new Set(value.snapshots.map(row=>row.id)).size!==value.snapshots.length)ctx.addIssue({code:"custom",message:"Incomplete snapshot page"});
  for(const row of value.snapshots)if(row.isLatestCompleted!==(row.id===value.latestCompletedId)||row.canDelete&&(row.isLatestCompleted||row.activeJobId!==null||["queued","running"].includes(row.status)))ctx.addIssue({code:"custom",message:"Invalid cleanup eligibility"});
});
export type SnapshotHistory=z.infer<typeof snapshotHistorySchema>;
export type SnapshotHistoryRow=z.infer<typeof snapshotHistoryRowSchema>;
export const snapshotCleanupResultSchema=z.object({projectId:z.uuid(),deletedCount:z.number().int().min(1).max(50),remainingCount:z.number().int().nonnegative()});
export const projectDeletionResultSchema=z.object({projectId:z.uuid(),deleted:z.literal(true),deletedSnapshots:z.number().int().nonnegative()});
export const managementMessages:Record<string,string>={
  UNAUTHENTICATED:"Your session expired. Sign in again.",NOT_FOUND:"The repository or selected snapshots are no longer available. Refresh the list.",
  CONFIRMATION_REQUIRED:"Type the full owner/repository name exactly to confirm.",INVALID_SELECTION:"Select between 1 and 50 different snapshots.",INVALID_INPUT:"The request was invalid. Refresh and try again.",
  SNAPSHOT_BUSY:"A selected snapshot has an active analysis. Cancel it and wait for it to stop before removing it.",
  LATEST_SNAPSHOT_PROTECTED:"The newest completed snapshot is kept. Refresh the list and select older scans, or delete the whole repository.",
  MANAGEMENT_SETUP_REQUIRED:"Repository management needs database migration 014.",MANAGEMENT_UNAVAILABLE:"The request could not be completed. Refresh the list before trying again.",
};
