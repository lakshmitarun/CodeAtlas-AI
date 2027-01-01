// Shared only with the offline Redis verification fixture. No credentials or IPs.
export const abuseScript=`local retry = 0
for i, key in ipairs(KEYS) do
  local count = tonumber(redis.call('GET', key) or '0')
  local ttl = redis.call('PTTL', key)
  if count > 0 and ttl < 0 then return {-1, 60} end
  if count >= tonumber(ARGV[(i-1)*2+1]) then retry = math.max(retry, math.max(1, math.ceil(ttl/1000))) end
end
if retry > 0 then return {0, retry} end
for i, key in ipairs(KEYS) do
  local count = redis.call('INCR', key)
  if count == 1 then redis.call('PEXPIRE', key, tonumber(ARGV[(i-1)*2+2])*1000) end
end
return {1, 0}`;
