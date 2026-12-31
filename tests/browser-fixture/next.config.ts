import type {NextConfig} from "next";
import path from "node:path";
const config:NextConfig={turbopack:{root:path.resolve(import.meta.dirname,"../.."),rules:{"*.css":{loaders:["@tailwindcss/turbopack"],as:"*.css"}}},serverExternalPackages:["@electric-sql/pglite"]};
export default config;
