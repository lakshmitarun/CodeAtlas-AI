import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,it,expect,vi} from "vitest";
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn(),push:vi.fn()})}));
import {RepositoryList,type RepositoryCard} from "../app/dashboard/repository-list";
import {AuthForm} from "../app/login/auth-form";
vi.mock("../app/login/actions",()=>({authenticate:vi.fn()}));
const base:RepositoryCard={id:"project",owner:"owner",repo:"repo",status:"cancelled",commit:"abc1234",files:25,frameworks:[],createdAt:"2026-01-01"};
describe("dashboard journey recovery",()=>{
  it("offers a direct retry after cancellation or failure",()=>{
    for(const status of ["cancelled","failed"]){
      const html=renderToStaticMarkup(createElement(RepositoryList,{projects:[{...base,status}]}));
      expect(html).toContain("Retry analysis");expect(html).not.toContain("Import again");expect(html).not.toContain("Explore repository");
    }
  });
  it("keeps completed results pinned and accessible while another scan is active",()=>{
    const html=renderToStaticMarkup(createElement(RepositoryList,{projects:[{...base,status:"running",latestCompletedSnapshotId:"completed-snapshot",jobId:"job",progress:40}]}));
    expect(html).toContain("Open last completed scan");expect(html).toContain("/projects/project?snapshot=completed-snapshot");expect(html).toContain("25 files");expect(html).toContain("Cancel");expect(html).toContain("Refresh status");expect(html).not.toContain("Retry analysis");
  });
  it("keeps finished cards pinned to their completed scan",()=>{
    const html=renderToStaticMarkup(createElement(RepositoryList,{projects:[{...base,status:"succeeded",latestCompletedSnapshotId:"completed-snapshot"}]}));
    expect(html).toContain("Explore repository");expect(html).toContain("snapshot=completed-snapshot");expect(html).not.toContain("Retry analysis");
  });
  it("applies the stronger password requirement to signup without blocking existing logins",()=>{
    const signin=renderToStaticMarkup(createElement(AuthForm));const signup=renderToStaticMarkup(createElement(AuthForm,{signup:true}));
    expect(signin).toContain('minLength="1"');expect(signin).toContain("Enter your existing password.");expect(signin).toContain("Forgot password?");
    expect(signup).toContain('minLength="12"');expect(signup).not.toContain('minLength="1"');expect(signup).toContain("Confirm password");
  });
});
