'use strict';
// Path allowlist from telemt 66708d2 src/api/discovery/fields.json (paths only).
const stable = new Set(require('./fields-3.5.17.json'));
const routes = {
  config_schema:'GET /v1/config/schema', config_state:'GET /v1/config/state',
  config_get:'GET /v1/config', config_validate:'POST /v1/config/validate',
  config_patch:'PATCH /v1/config', access_policy_get:'GET /v1/access/policy',
  access_policy_patch:'PATCH /v1/access/policy', reload:'POST /v1/system/reload',
  reload_status:'GET /v1/system/reload/{id}',
};
function compatible(caps) {
  const version=String(caps?.software_version).split('+',1)[0];
  const match = /^3\.(\d+)\.(\d+)$/.exec(version);
  return !!match && (+match[1]>5 || (+match[1]===5 && +match[2]>=17))
    && caps.api_version==='v1' && caps.schema_version===1 && Array.isArray(caps.operations);
}
function allowed(caps,id) {
  if (!compatible(caps) || !Object.hasOwn(routes,id)) return false;
  const op = caps.operations.find(item=>item?.id===id);
  if (!op || op.method+' '+op.path!==routes[id] || op.supported!==true ||
      op.enabled!==true || op.available!==true) return false;
  if (op.method==='GET') return true;
  if (op.if_match!==true || (id!=='reload' && op.if_runtime_match!==true)) return false;
  if (id==='config_validate') return op.read_only_operation===true;
  return caps.read_only===false && op.mutable===true && !op.mutation_blocked_reason;
}
function stableFields(schema) {
  if(schema?.schema_version!==1 || !Array.isArray(schema.fields)) return [];
  return schema.fields.filter(field=>stable.has(field?.path));
}
function aligned(state,revision,policy) {
  const token=state?.runtime?.runtime_match;
  if(state?.reload_observation!=='sampled' || (state.reload &&
    !['succeeded','failed','rolled_back'].includes(state.reload.phase))) return false;
  return !!revision && state.runtime_sample_current===true && state.desired_status==='valid'
    && state.desired_revision===revision && typeof token==='string' && /^[a-f0-9:]{1,128}$/i.test(token)
    && (!policy || (policy.revision===revision && policy.data?.runtime?.runtime_match===token));
}
function validationMatches(result,revision,token) {
  return !!token && !!revision && result?.valid===true && result.base_revision===revision
    && result.runtime?.runtime_match===token;
}
const scalarFields = {
  user_max_tcp_conns_global_each:'TCP connections per user',
  user_max_unique_ips_global_each:'Unique IPs per user',
  user_max_unique_ips_mode:'IP counting mode',
  user_max_unique_ips_window_secs:'Window (seconds)',
};
const modes=['active_window','time_window','combined'];
function integer(raw,min=0,max=Number.MAX_SAFE_INTEGER) {
  const n=Number(raw);
  if(!/^\d+$/.test(String(raw)) || !Number.isSafeInteger(n) || n<min || n>max)
    throw Error('Enter whole numbers within the allowed range. Window must be positive.');
  return n;
}
function policyPatch(base,draft) {
  const patch={};
  for(const key of Object.keys(scalarFields)) {
    const raw=draft[key];
    if(raw===base[key]) continue;
    if(raw===null) { patch[key]=null; continue; }
    if(key==='user_max_unique_ips_mode' && !modes.includes(raw)) throw Error('Choose a supported IP mode.');
    const value=key==='user_max_unique_ips_mode'?raw:integer(raw,key.endsWith('_secs')?1:0);
    if(value!==base[key]) patch[key]=value;
  }
  const changes={};
  for(const [key,row] of Object.entries(draft.cidr_rate_limits)) {
    if(!/^(?:[0-9a-f:.]+|\*[46]?)\/\d{1,3}$/i.test(key)) throw Error('Use a CIDR or a subnet template.');
    const up=integer(row.up_bps,0,1e11), down=integer(row.down_bps,0,1e11);
    if(!up && !down) throw Error('At least one rate must be positive.');
    const old=base.cidr_rate_limits[key];
    if(up!==old?.up_bps || down!==old?.down_bps) changes[key]={up_bps:up,down_bps:down};
  }
  for(const key of Object.keys(base.cidr_rate_limits))
    if(!Object.hasOwn(draft.cidr_rate_limits,key)) changes[key]=null;
  if(Object.keys(changes).length) patch.cidr_rate_limits=changes;
  return patch;
}
module.exports={compatible,allowed,aligned,validationMatches,stableFields,scalarFields,modes,policyPatch};
