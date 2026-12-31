import { describe, expect, it } from "vitest";
import { databaseAccessLabel, explainDatabaseOperation, findingGuide } from "../lib/explanations";
describe("plain-language result explanations", () => {
  it("names MongoDB from Mongoose without guessing Prisma's database engine", () => {
    expect(databaseAccessLabel("mongoose")).toBe("MongoDB (Mongoose)");
    expect(databaseAccessLabel("mongodb")).toBe("MongoDB (native driver)");
    expect(databaseAccessLabel("prisma")).toContain("not identified");
    expect(databaseAccessLabel("unknown")).toContain("not identified");
  });
  it("describes find-and-update/delete operations as writes rather than reads", () => {
    expect(explainDatabaseOperation("mongoose", "User", "findOneAndDelete")).toContain("Removes data");
    expect(explainDatabaseOperation("mongoose", "User", "findByIdAndUpdate")).toContain("Updates data");
    expect(explainDatabaseOperation("mongoose", "User", "save")).toContain("insert or update");
    expect(explainDatabaseOperation("mongoose", "User", "findOne")).toContain("Looks for one record");
    expect(explainDatabaseOperation("mongodb", "orders", "insertOne")).toContain("orders collection in MongoDB");
    expect(explainDatabaseOperation("mongodb", "orders", "bulkWrite")).toContain("batch");
  });
  it("keeps raw HTML guidance conditional and distinguishes detection from impact", () => {
    const guide = findingGuide("security/raw-html");
    expect(guide.steps.join(" ")).toContain("dangerouslySetInnerHTML");
    expect(guide.caution).toContain("does not prove a vulnerability");
    expect(findingGuide("unknown/rule").caution).toContain("not a confirmed runtime failure");
  });
  it("explains Prisma returning writes without guessing the engine",()=>{
    expect(explainDatabaseOperation("prisma","user","createManyAndReturn")).toBe("Creates records using the user model through Prisma and returns the created records.");
    expect(explainDatabaseOperation("prisma","user","updateManyAndReturn")).toBe("Updates records using the user model through Prisma and returns the updated records.");
  });
});
