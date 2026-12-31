import {renderToStaticMarkup} from "react-dom/server";
import {describe,it,expect,vi} from "vitest";
import {NodeChangeset,EdgeChangeset} from "@xyflow/react";
vi.mock("../app/login/actions",()=>({signOut:vi.fn()}));
import {WorkspaceShell} from "../app/components/workspace-shell";
import {graphSelectionChange} from "../lib/graph";

describe("keyboard workspace navigation",()=>{
  it("provides a focusable skip destination and marks the active pinned repository view",()=>{
    const html=renderToStaticMarkup(WorkspaceShell({project:{id:"project",owner:"owner",repo:"repo"},active:"files",snapshotId:"scan",children:"Content"}));
    expect(html).toContain('href="#workspace-content"');
    expect(html).toContain('id="workspace-content" tabindex="-1"');
    expect(html).toContain('aria-current="page" href="/projects/project?view=files&amp;snapshot=scan"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    const dashboard=renderToStaticMarkup(WorkspaceShell({children:"Content"}));
    expect(dashboard).toContain('aria-current="page" href="/dashboard"');
  });
  it("reflects keyboard select and Escape without letting layout changes clear the inspector",()=>{
    expect(graphSelectionChange(null,new NodeChangeset([{type:"select",id:"folder",selected:true}]))).toBe("folder");
    expect(graphSelectionChange("folder",new NodeChangeset([{type:"select",id:"folder",selected:false}]))).toBeNull();
    expect(graphSelectionChange(null,new EdgeChangeset([{type:"select",id:"import",selected:true}]))).toBe("import");
    expect(graphSelectionChange("folder",[{type:"dimensions",id:"folder"}])).toBeUndefined();
    expect(graphSelectionChange("folder",[{type:"select",id:"other",selected:false}])).toBeUndefined();
    expect(graphSelectionChange("folder",[{type:"select",id:"folder",selected:false},{type:"select",id:"other",selected:true}])).toBe("other");
  });
});
