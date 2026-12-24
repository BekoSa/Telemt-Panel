const test = require('node:test');
const assert = require('node:assert/strict');
const {allowed, policyPatch, aligned, validationMatches, stableFields} = require('../src/control.cjs');
const {parseConnectionLink,buildConnectionLink} = require('../src/link-configurator.cjs');
const op={id:'access_policy_patch',method:'PATCH',path:'/v1/access/policy',supported:true,enabled:true,available:true,mutable:true,if_match:true,if_runtime_match:true};
const caps={api_version:'v1',schema_version:1,software_version:'3.5.17',read_only:false,operations:[op]};
test('policy writes need exact v1 operation, current schema and explicit permission',()=>{
  assert.equal(allowed(caps,op.id),true);
  for(const delta of [{available:null},{available:false},{enabled:false},{supported:false},{mutable:false},{path:'/v1/config'},{method:'POST'},{if_runtime_match:false},{if_match:false}])
    assert.equal(allowed({...caps,operations:[{...op,...delta}]},op.id),false);
  for(const delta of [{read_only:true},{schema_version:2},{api_version:'v2'},{software_version:'3.5.9'},{operations:null}])
    assert.equal(allowed({...caps,...delta},op.id),false);
  assert.equal(allowed(undefined,op.id),false);
});
test('read-only validation is distinct from mutation',()=>{
  const validation={...op,id:'config_validate',method:'POST',path:'/v1/config/validate',mutable:false,read_only_operation:true};
  assert.ok(allowed({...caps,read_only:true,operations:[validation]},validation.id));
});
const policy={user_max_tcp_conns_global_each:4,user_max_unique_ips_global_each:2,user_max_unique_ips_mode:'combined',user_max_unique_ips_window_secs:60,cidr_rate_limits:{'192.0.2.0/24':{up_bps:0,down_bps:1000}}};
test('policy patch is sparse, retains zero and supports explicit CIDR removal',()=>{
  assert.deepEqual(policyPatch(policy,{...policy,user_max_tcp_conns_global_each:'0',cidr_rate_limits:{}}),{user_max_tcp_conns_global_each:0,cidr_rate_limits:{'192.0.2.0/24':null}});
  assert.deepEqual(policyPatch(policy,policy),{});
  assert.deepEqual(policyPatch(policy,{...policy,user_max_unique_ips_mode:null}),{user_max_unique_ips_mode:null});
  const rate={up_bps:'100',down_bps:'0'};
  assert.deepEqual(policyPatch(policy,{...policy,cidr_rate_limits:{...policy.cidr_rate_limits,'*4/24':rate}}),{cidr_rate_limits:{'*4/24':{up_bps:100,down_bps:0}}});
});
test('invalid rates, unsafe integers, empty windows and unknown modes are rejected',()=>{
  for(const delta of [{user_max_unique_ips_mode:'other'},{user_max_unique_ips_window_secs:'0'},{user_max_tcp_conns_global_each:'1e4'},{user_max_unique_ips_global_each:'9007199254740992'},...['0','-1','100000000001',''].map(n=>({cidr_rate_limits:{'*6/64':{up_bps:n,down_bps:0}}}))])
    assert.throws(()=>policyPatch(policy,{...policy,...delta}));
});
test('changing disk or runtime invalidates the snapshot and validation',()=>{
  const state={runtime_sample_current:true,desired_status:'valid',desired_revision:'abc',runtime:{runtime_match:'1:2'},reload_observation:'sampled'};
  const policy={revision:'abc',data:{runtime:state.runtime}};
  assert.ok(aligned(state,'abc',policy));assert.ok(!aligned(state,'abc',{...policy,revision:'def'}));
  assert.ok(!aligned({...state,runtime_sample_current:false},'abc'));
  assert.ok(!aligned(state,'abc',{...policy,data:{runtime:{runtime_match:'1:3'}}}));
  const good={valid:true,base_revision:'abc',runtime:state.runtime};
  assert.ok(validationMatches(good,'abc','1:2'));
  assert.ok(!validationMatches(good,'abc','1:3'));
  assert.ok(!validationMatches(good,'def','1:2'));
  assert.ok(!validationMatches({...good,valid:false},'abc','1:2'));
});
test('only known stable field paths are displayed',()=>{
  assert.deepEqual(stableFields({schema_version:1,fields:[{path:'general.links.public_host'},{path:'server.client_mss_prefix'}]}).map(f=>f.path),['general.links.public_host']);
});
test('links reject ambiguous parameters, non-proxy URLs, credentials and malformed hosts',()=>{
  const secret='0'.repeat(32), tail='?server=demo.example&port=443&secret='+secret;
  for(const link of ['tg://x@proxy'+tail,'tg://proxy'+tail+'&secret='+secret,'tg://proxy/path'+tail,'tg://proxy'+tail+'#fragment','tg://proxy'+tail+'&foo=bar','https://proxy'+tail,'tg://proxy'+tail.replace('443','0x1bb'),'tg://webproxy'+tail])
    assert.throws(()=>parseConnectionLink(link));
  for(const host of ['demo.example:443','::bad::','abc..def','[host]','999.999.999.999'])
    assert.throws(()=>buildConnectionLink({kind:'secure',secret,port:443,host}));
});
test('active or unsampled reload blocks competing writes',()=>{
  const state={runtime_sample_current:true,desired_status:'valid',desired_revision:'abc',runtime:{runtime_match:'ab:2:5'},reload_observation:'sampled'};
  for(const phase of ['accepted','preparing','activating','draining','other'])
    assert.equal(aligned({...state,reload:{phase}},'abc'),false);
  assert.equal(aligned({...state,reload_observation:'busy'},'abc'),false);
  assert.equal(aligned({...state,reload:{phase:'succeeded'}},'abc'),true);
});
