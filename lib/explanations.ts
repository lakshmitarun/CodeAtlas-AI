import type {FlowAnalysis,PrismaDatabase} from "./analysis-flow";

export function databaseAccessLabel(provider: string,database?:PrismaDatabase) {
  if(provider==="prisma"&&database){const label={postgresql:"PostgreSQL",mysql:"MySQL",sqlite:"SQLite",sqlserver:"SQL Server",mongodb:"MongoDB",cockroachdb:"CockroachDB"}[database.engine];return `${label} (Prisma)`;}
  return provider === "mongoose" ? "MongoDB (Mongoose)" : provider === "mongodb" ? "MongoDB (native driver)" : provider === "supabase" ? "Supabase (PostgreSQL)" : provider === "prisma" ? "Prisma · database engine not identified" : "Database type not identified";
}

export function databaseAccessGroups(operations:FlowAnalysis["operations"]) {
  const groups=new Map<string,{provider:string;label:string;evidence:PrismaDatabase["evidence"]}>();
  for(const operation of operations) {
    const label=databaseAccessLabel(operation.provider,operation.database);
    if(!groups.has(label))groups.set(label,{provider:operation.provider,label,evidence:[]});
    const group=groups.get(label)!;
    for(const item of operation.database?.evidence??[])if(group.evidence.length<8&&!group.evidence.some(ref=>ref.path===item.path&&ref.line===item.line&&ref.end_line===item.end_line))group.evidence.push(item);
  }
  return [...groups.values()];
}

export { findingGuide } from "./finding-guidance";

export function explainDatabaseOperation(provider: string, target: string, operation: string) {
  const storage = provider === "mongoose" ? `the ${target} model in MongoDB` : provider === "mongodb" ? `the ${target} collection in MongoDB` : provider === "prisma" ? `the ${target} model through Prisma` : `the ${target} table through Supabase`;
  if (["createIndex","createIndexes"].includes(operation)) return `Creates an index for ${storage}. Inspect its keys and options in the source; a TTL index can expire records.`;
  if (["indexes","listIndexes"].includes(operation)) return `Reads index definitions for ${storage}.`;
  if (["dropIndex","dropIndexes"].includes(operation)) return `Removes index definitions from ${storage}. This changes indexing rather than deleting the collection’s documents.`;
  if (operation === "bulkWrite") return `Runs a batch of database changes using ${storage}. Inspect the source for the individual changes.`;
  if (operation === "save") return `Saves a document using ${storage}. This may insert or update data.`;
  if (operation === "createManyAndReturn") return `Creates records using ${storage} and returns the created records.`;
  if (operation === "updateManyAndReturn") return `Updates records using ${storage} and returns the updated records.`;
  if (/upsert/i.test(operation)) return `Creates or updates data using ${storage}.`;
  if (/delete|remove/i.test(operation)) return `Removes data using ${storage}.`;
  if (/update|replace/i.test(operation)) return `Updates data using ${storage}.`;
  if (/create|insert/i.test(operation)) return `Creates data using ${storage}.`;
  if (/count|aggregate|groupBy|distinct/i.test(operation)) return `Calculates a result from data using ${storage}.`;
  if (/findOne|findById|findUnique|findFirst/i.test(operation)) return `Looks for one record using ${storage}.`;
  if (/find|select/i.test(operation)) return `Reads records using ${storage}.`;
  return `Calls ${operation} using ${storage}.`;
}
