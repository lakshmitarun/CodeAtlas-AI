export const parserImage="codeatlas-parser:local";
export const parserEntrypoint=["--signal=KILL","130s","node","--max-old-space-size=256","worker/parser/main.mjs"];

// These values come from trusted application policy, never repository input.
export function dockerPolicyArgs(name:string) {
  if(!/^codeatlas-parser-[a-f0-9-]{36}$/.test(name))throw new Error("INVALID_SANDBOX_NAME");
  return ["run","--rm","-i","--name",name,"--pull=never","--init","--restart=no","--no-healthcheck","--label=io.codeatlas.sandbox=parser",
    "--user=10001:10001","--workdir=/opt/codeatlas","--hostname=parser","--network=none","--ipc=none","--cgroupns=private","--read-only",
    "--memory=512m","--memory-swap=512m","--cpus=1","--pids-limit=64","--ulimit=nofile=256:256","--ulimit=core=0",
    "--cap-drop=ALL","--security-opt=no-new-privileges","--log-driver=none",
    "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=16m"];
}

export function parserEnvironment() {
  const env:NodeJS.ProcessEnv={NODE_ENV:"production",NODE_NO_WARNINGS:"1"};
  for(const key of ["PATH","SystemRoot","WINDIR"])if(process.env[key])env[key]=process.env[key];
  return env;
}

export function dockerEnvironment() {
  const env=parserEnvironment();
  // CLI context/TLS settings belong to the trusted host. No -e/--env-file
  // argument copies these (or worker secrets) into a parser container.
  for(const key of ["HOME","USERPROFILE","DOCKER_HOST","DOCKER_CONTEXT","DOCKER_CONFIG","DOCKER_TLS_VERIFY","DOCKER_CERT_PATH","XDG_RUNTIME_DIR"])if(process.env[key])env[key]=process.env[key];
  return env;
}
