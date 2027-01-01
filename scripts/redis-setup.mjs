import {randomBytes} from 'node:crypto';
import {lstat,mkdir,realpath,writeFile} from 'node:fs/promises';
import {resolve,relative,isAbsolute} from 'node:path';

export async function prepareRedisSettings(root){
  const workspace=await realpath(root),directory=resolve(workspace,'coverage');
  await mkdir(directory,{recursive:true,mode:0o700});
  if((await lstat(directory)).isSymbolicLink())throw new Error('UNSAFE_REDIS_SETUP_PATH');
  const actual=await realpath(directory),local=relative(workspace,actual);
  if(isAbsolute(local)||local.startsWith('..'))throw new Error('UNSAFE_REDIS_SETUP_PATH');
  const file=resolve(directory,'production-redis.env');
  try{
    const info=await lstat(file);
    if(!info.isFile()||info.isSymbolicLink())throw new Error('UNSAFE_REDIS_SETUP_PATH');
    // Re-running setup must never rotate an existing key or replace user values.
    return {status:'preserved',file:'coverage/production-redis.env'};
  }catch(error){if(error.code!=='ENOENT')throw error;}
  const content=`# PRIVATE production Redis setup. Git-ignored; never commit or share this file.
# This file is NOT loaded by npm run dev. Leave .env.local and .env.worker alone.
# Fill only the two empty fields from Upstash > Connect > REST.
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=
# Generated locally. Keep this value; setup never prints or rotates it.
ABUSE_IP_HASH_KEY=${randomBytes(32).toString('hex')}
`;
  await writeFile(file,content,{flag:'wx',mode:0o600});
  return {status:'created',file:'coverage/production-redis.env'};
}
