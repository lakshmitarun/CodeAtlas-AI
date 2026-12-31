import {describe,it,expect} from "vitest";
import {analyze} from "../worker/parser/analyze.mjs";
import {resultSchema} from "../worker/contracts";

const scan=(main:string,routes='import {Router} from "express";\nconst router=Router();\nrouter.get("/users",()=>{});\nexport default router;')=>resultSchema.parse(analyze([
  {path:'main.ts',content:'import express from "express";\nimport routes from "./routes";\n'+main},
  {path:'routes.ts',content:routes},
])).coverage.flows!;

describe('source-proven Express mount paths',()=>{
  it('follows fluent use chains with exact mount method lines',()=>{
    const flows=scan('const app=express();\napp.use("/v1",routes);','import {Router} from "express";\nconst child=Router();\nchild.get("/users",()=>{});\nconst api=Router()\n .use((req,res,next)=>next())\n .use("/api",child);\nexport default api;');
    expect(flows.routes[0]).toMatchObject({route:'/v1/api/users',mounted:true,mount_evidence:[{path:'main.ts',line:4,end_line:4},{path:'routes.ts',line:6,end_line:6}]});
  });
  it('follows a returned inline router mount with known middleware before the router',()=>{
    const flows=scan('const app=express();\nconst auth=(req,res,next)=>next();\napp.use(auth,routes);');
    expect(flows.routes[0]).toMatchObject({route:'/users',mounted:true});
  });
  it('supports inline router arrays and literal alternative prefixes',()=>{
    const flows=scan('const app=express();\napp.use(["/api","/v2"],[(req,res,next)=>next(),routes]);');
    expect(flows.routes.map(route=>route.route).sort()).toEqual(['/api/users','/v2/users']);
    expect(flows.routes.every(route=>route.mounted)).toBe(true);
  });
  it.each([
    'const app=express();app.use(prefix,routes);',
    'const app=express();app.use(["/api",unknown],routes);',
    'const app=express();app.use(/api/,routes);',
    'const app=express();app.use(...unknown,routes);',
  ])('keeps uncertain prefixes unmounted: %s',body=>{
    const flows=scan(body);expect(flows.routes[0]).toMatchObject({route:'/users',mounted:false});expect(flows.unresolved_routes).toBeGreaterThan(0);
  });
  it('does not manufacture fluent identity after use was overwritten',()=>{
    const flows=scan('const app=express();const alias=app;alias.use=unknown;const chain=app.use("/api",routes);chain.get("/fake",()=>{});');
    expect(flows.routes.some(route=>route.route==='/fake')).toBe(false);
    expect(flows.routes[0]).toMatchObject({route:'/users',mounted:false});
  });
  it('preserves literal dot segments instead of normalizing them into another API address',()=>{
    expect(scan('const app=express();app.use("/api",routes);','import {Router} from "express";const router=Router();router.get("/../users",()=>{});export default router;').routes[0].route).toBe('/api/../users');
  });
  it('bounds cycles while retaining an independent source-proven mount',()=>{
    const flows=scan('const app=express();app.use("/api",routes);','import {Router} from "express";const router=Router();router.use("/loop",router);router.get("/users",()=>{});export default router;');
    expect(flows.routes).toHaveLength(1);expect(flows.routes[0].route).toBe('/api/users');
  });
});
