export function vercelSandboxConfig(env:Record<string,string|undefined>=process.env) {
  // Never honor an SDK API endpoint override with worker credentials.
  if(env.VERCEL_SANDBOX_API_URL)throw new Error('WORKER_VERCEL_API_OVERRIDE_DENIED');
  const image=env.VERCEL_SANDBOX_IMAGE??'vercel/sandbox/node:24';
  if(image!=='vercel/sandbox/node:24'&&!/^vercel\/sandbox\/node(?::24)?@sha256:[a-f0-9]{64}$/.test(image))throw new Error('WORKER_VERCEL_IMAGE_INVALID');
  const region=env.VERCEL_SANDBOX_REGION??'bom1';
  if(!/^[a-z]{3}[1-9]$/.test(region))throw new Error('WORKER_VERCEL_REGION_INVALID');
  if(!env.VERCEL_OIDC_TOKEN_FILE&&!env.VERCEL_OIDC_TOKEN&&!(env.VERCEL_TOKEN&&env.VERCEL_PROJECT_ID&&(env.VERCEL_TEAM_ID||env.VERCEL_ORG_ID)))throw new Error('WORKER_VERCEL_AUTH_REQUIRED');
  return {image,region};
}
