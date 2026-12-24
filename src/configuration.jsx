import React,{useEffect,useRef,useState} from 'react';
import control from './control.cjs';
import AccessPolicy from './access-policy.jsx';
import {useReveal} from './privacy.jsx';

const {compatible,allowed,aligned,validationMatches,stableFields,scalarFields}=control;
const names={state:'Published state',policy:'Access policy',patch:'Validate & apply',schema:'API & schema'};
const human=value=>String(value??'unknown').replaceAll('_',' ');
const statusOf=e=>e?.status?'HTTP '+e.status:'unavailable';
function impact(data){
  return [data?.runtime_reload_required&&'Runtime reload required',data?.process_restart_required&&'Process restart required',
    data?.deferred_process_fields?.length&&'Deferred: '+data.deferred_process_fields.join(', ')].filter(Boolean).join(' · ');
}

function Published({state,fields}){
  const [query,search]=useState('');
  if(!state) return <p>Published state unavailable. The desired snapshot alone does not establish runtime state.</p>;
  const comparison=state.comparison||{};
  const known=new Map(fields.map(field=>[field.path,field]));
  const saved=new Map(state.desired?.fields?.map(row=>[row.path,row]));
  const published=new Map(state.effective?.fields?.map(row=>[row.path,row]));
  const rows=[...new Set([...saved.keys(),...published.keys()])].filter(path=>known.has(path)&&path.includes(query.trim()));
  const display=(path,row)=>{
    if(!row||!row.present) return '—';
    if(row.redacted||known.get(path).sensitivity!=='public') return 'Hidden';
    if(typeof row.value==='number'||typeof row.value==='boolean') return String(row.value);
    if(known.get(path).value?.enum?.includes(row.value)) return human(row.value);
    return row.entries!=null?row.entries+' entries':'Present';
  };
  return <>
    <div className="card-grid">
      {[['Disk',state.desired_status],['Publication',comparison.status],['Generation',state.runtime?.active_generation],
        ['Config epoch',state.runtime?.config_epoch],['Watcher',state.watcher?.phase??'No sample'],['Last reload',state.reload?.phase??'No sample']].map(([key,value])=>
        <div className="stat-card" key={key}><div className="stat-label">{key}</div><strong>{human(value)}</strong></div>)}
    </div>
    <section className="card"><h2>Published configuration</h2>
      <p>Runtime sample {state.runtime_sample_current?'current':'stale'} · Subsystem convergence {human(state.subsystem_convergence)}</p>
      {[['Watcher',comparison.watcher_pending_paths],['Generation reload',comparison.generation_pending_paths],
        ['Process restart',comparison.process_deferred_paths],['Runtime derived',comparison.runtime_derived_paths]].map(([key,paths])=>
        <div className="data-row" key={key}><span className="data-key">{key}</span><span className="data-val">{paths?.length?paths.join(', '):comparison.status==='unknown'?'Unknown':'None reported'}</span></div>)}
      {(comparison.truncated||state.desired?.truncated||state.effective?.truncated)&&<p className="warning">Partial results. Telemt truncated this sample.</p>}
      <p>Comparison covers the selected configuration sections. Published values do not prove subsystem adoption.</p>
    </section>
    <section className="card"><h2>Field comparison</h2>
      <input className="form-input" placeholder="Filter by field path" aria-label="Filter published fields" value={query} onChange={e=>search(e.target.value)}/>
      <p>Public numbers, flags and enumerations only. Other values stay hidden.</p>
      {!rows.length?<p>No matching projected fields.</p>:<div className="tbl-wrap"><table><thead><tr><th>Path</th><th>Desired</th><th>Published</th><th>Difference</th></tr></thead>
        <tbody>{rows.map(path=><tr key={path}><td>{path}</td><td>{display(path,saved.get(path))}</td><td>{display(path,published.get(path))}</td>
          <td>{human(saved.get(path)?.differs??published.get(path)?.differs)}</td></tr>)}</tbody></table></div>}
    </section>
  </>;
}

function Discovery({caps,fields}){
  const [query,search]=useState('');
  const rows=fields.filter(f=>f.path.includes(query.trim()));
  return <section className="card"><h2>Control API</h2>
    <p>{caps?.api_version??'Unknown API'} · Schema {caps?.schema_version??'unavailable'} · {fields.length} known fields</p>
    {compatible(caps)&&caps.operations.filter(op=>['config_get','config_schema','config_state','config_validate','config_patch','access_policy_get','access_policy_patch','reload','reload_status'].includes(op?.id)).map(op=>
      <div key={op.id} className="data-row"><span className="data-key">{human(op.id)}</span><span className="data-val">{allowed(caps,op.id)?'Available':human(op.mutation_blocked_reason||op.disabled_reason||op.unavailable_reason||'Unavailable')}</span></div>)}
    <h3>Schema · 3.5.17 fields</h3>
    <input className="form-input" aria-label="Search schema" value={query} onChange={e=>search(e.target.value)} placeholder="Search field paths"/>
    <p>{rows.length} matches. Showing up to 50.</p>
    {rows.slice(0,50).map(f=><div key={f.path} className="data-row"><span className="data-key">{f.path}</span>
      <span className="data-val">{f.value?.type||'Custom'} · {f.api?.write_routes?.join(', ')||'No write route'} · {human(f.apply?.effect)}</span></div>)}
  </section>;
}

export default function TelemtConfigPage({api,onBusy}){
  const [tab,setTab]=useState('state');
  const [snapshot,setSnapshot]=useState({});
  const [busy,setBusy]=useState('Reading configuration');
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [patchText,setPatchText]=useState('');
  const [checked,setChecked]=useState(null);
  const [blocked,setBlocked]=useState(false);
  const [shown,reveal]=useReveal();
  const lock=useRef(false), alive=useRef(true);
  const {caps,config,policy,state,schema,issues=[],serial=0}=snapshot;
  const revision=config?.revision;
  const runtime=state?.runtime?.runtime_match;
  const fields=stableFields(schema);
  const ready=!blocked && aligned(state,revision);
  const can=id=>allowed(caps,id);
  const canValidate=ready&&can('config_validate');
  const canApply=canValidate&&can('config_patch')&&validationMatches(checked,revision,runtime);
  const policyData=policy?.data;
  const keys=[...Object.keys(scalarFields),'cidr_rate_limits'];
  const policyReady=keys.every(key=>policyData?.desired?.[key]!=null&&policyData?.effective?.[key]!=null);
  const policyWritable=ready&&policyReady&&can('access_policy_patch')&&aligned(state,revision,policy)
    && keys.every(key=>fields.some(f=>f.path==='access.'+key && f.api?.write_routes?.includes('PATCH /v1/access/policy')));

  async function read(){
    reveal(false);setChecked(null);
    const issues=[];
    const get=async path=>{
      try { return await api(path); }
      catch(e){issues.push(path+' '+statusOf(e));return null;}
    };
    const caps=(await get('/capabilities'))?.data;
    const fetchIf=(id,path)=>allowed(caps,id)?get(path):null;
    const [config,state,policy,schema]=await Promise.all([
      !compatible(caps)?get('/config'):fetchIf('config_get','/config'),
      fetchIf('config_state','/config/state'),fetchIf('access_policy_get','/access/policy'),fetchIf('config_schema','/config/schema')
    ]);
    if(!alive.current) return;
    setSnapshot(old=>({config,caps,state:state?.data,policy,schema:schema?.data,issues,serial:(old.serial||0)+1}));
  }
  async function run(label,action){
    if(lock.current) return;
    lock.current=true;onBusy(true);setBusy(label);setMessage('');setError('');
    try { await action(); }
    catch(e){
      setChecked(null);
      if(label==='Reload') setBlocked(true);
      if(e.status===409||['revision_conflict','runtime_conflict'].includes(e.code)){
        setBlocked(true);
        setError('Revision or runtime conflict. Nothing retried. Refresh the snapshot and review your changes before saving.');
      }else{
        if(!e.status||e.status>=500||e.status===403) setBlocked(true);
        setError(label+' failed · '+statusOf(e)+'. Check published state before retrying.');
      }
    }finally{
      lock.current=false;
      if(alive.current){setBusy('');onBusy(false);}
    }
  }
  useEffect(()=>{
    alive.current=true;
    run('Reading configuration',read);
    return ()=>{alive.current=false;onBusy(false);};
  },[]);
  const refresh=()=>run('Reading configuration',async()=>{await read();setBlocked(false);});
  const savePolicy=patch=>{
    if(!policyWritable||!confirm('Save the listed access policy changes? Publication by the watcher may take time.')) return;
    run('Saving policy',async()=>{
      await api('/access/policy','PATCH',patch,policy.revision,policyData.runtime.runtime_match);
      setMessage('Policy saved. Check published values after the watcher runs.');
      await read();
    });
  };
  function submit(apply){
    if(apply?!canApply:!canValidate) return;
    let patch;
    try{
      patch=JSON.parse(patchText);
      if(!patch||Array.isArray(patch)||typeof patch!=='object'||!Object.keys(patch).length) throw Error();
    }catch{setError('Enter a non-empty JSON object.');return;}
    run(apply?'Applying patch':'Validating patch',async()=>{
      if(!apply){
        const {data}=await api('/config/validate','POST',patch,revision,runtime);
        if(!validationMatches(data,revision,runtime)){
          setChecked(null);setError('Validation did not confirm this snapshot. Refresh and retry.');return;
        }
        setChecked(data);setMessage('Validated. No changes written.');return;
      }
      const result=await api('/config','PATCH',patch,revision,runtime);
      setPatchText('');setMessage('Patch saved. '+impact(result.data));await read();
    });
  }
  function reload(){
    if(!ready||!can('reload')||!can('reload_status')||!confirm('Drain for 30 seconds and reload the saved configuration with rollback on failure?')) return;
    run('Reload',async()=>{
      const accepted=await api('/system/reload','POST',{mode:'drain',timeout_secs:30,failure_policy:'rollback'},revision);
      const reloadId=accepted.data?.reload_id;
      if(!Number.isSafeInteger(reloadId)||reloadId<0) throw Error();
      for(let attempt=0;attempt<120&&alive.current;attempt++){
        const {data}=await api('/system/reload/'+reloadId);
        setBusy('Reload #'+reloadId+' · '+human(data.state));
        if(['succeeded','rolled_back','failed'].includes(data.state)){
          const note='Runtime reload '+human(data.state)+'. '+impact(data);
          if(data.state==='succeeded') setMessage(note); else setError(note);
          await read();return;
        }
        await new Promise(resolve=>setTimeout(resolve,1000));
      }
      throw Error();
    });
  }
  return <div className="control">
    <div className="page-hdr"><h1 className="page-title">Configuration</h1>
      <div className="page-actions">
        <button className="btn btn-ghost" disabled={!!busy} onClick={refresh}>Refresh snapshot</button>
        <button className="btn btn-danger" disabled={!!busy||!ready||!can('reload')||!can('reload_status')} onClick={reload}>Drain + reload</button>
      </div>
    </div>
    <div className="control-meta"><span>Telemt {caps?.software_version||'—'}</span>
      <span>{caps?.read_only===true?'Read only':compatible(caps)?'API v1':'Discovery unavailable'}</span><code>revision {revision||'unavailable'}</code></div>
    <div className="tabs">{Object.entries(names).map(([id,name])=><button key={id} disabled={!!busy} aria-pressed={tab===id} className={'tab '+(tab===id?'active':'')} onClick={()=>{reveal(false);setTab(id);}}>{name}</button>)}</div>
    <div role="status">{busy||message}</div>
    {state?.reload&& !['succeeded','rolled_back','failed'].includes(state.reload.phase)&&<p className="warning">Reload in progress · {human(state.reload.phase)}. Refresh after it finishes.</p>}
    {error&&<div className="error-box" role="alert">{error}</div>}
    {issues.length>0&&<p className="warning">{issues.join(' · ')}</p>}
    {!busy&&!compatible(caps)&&<p className="warning">Compatible discovery unavailable. Telemt 3.5.17+ with schema v1 is required. Snapshot viewing only.</p>}
    {!busy&&compatible(caps)&&!ready&&<p className="warning">No matching current snapshot. Writes paused. Refresh before continuing.</p>}
    {tab==='state'&&<Published state={state} fields={fields}/>}
    <div hidden={tab!=='policy'}>{policyReady?<AccessPolicy key={serial} policy={policyData} editable={policyWritable} busy={!!busy} save={savePolicy}/>:<p>Access policy unavailable on this connection.</p>}</div>
    {tab==='schema'&&<Discovery caps={caps} fields={fields}/>}
    {tab==='patch'&&<section className="card">
      <h2>Desired configuration</h2>
      <p>Snapshot and draft may contain credentials. Automatically hidden after 30 seconds or when leaving the window.</p>
      <button disabled={!!busy} className="btn btn-ghost" aria-pressed={shown} onClick={()=>reveal(!shown)}>{shown?'Hide':'Reveal'} snapshot and draft</button>
      {shown&&<><textarea aria-label="Desired configuration" className="form-input" readOnly rows="9" value={config?JSON.stringify(config.data,null,2):'Unavailable'}/>
      <h3>Sparse JSON patch</h3><p>Objects merge. Arrays replace all entries. Refresh discards unsaved policy edits and invalidates validation.</p>
      <textarea aria-label="Sparse JSON patch" className="form-input" rows="6" disabled={!!busy||!canValidate} value={patchText} onChange={e=>{setPatchText(e.target.value);setChecked(null);setMessage('');setError('');}} autoComplete="off" spellCheck={false}/></>}
      {!canValidate&&<p>Validation unavailable for this snapshot.</p>}
      {checked&&<div className="review">{checked.changed_paths?.length??0} changed paths · {checked.warnings?.length??0} warnings · {impact(checked.apply)||'No reload reported'}
        <p>{checked.changed_paths?.join(', ')}</p>
        {checked.warnings?.map((warning,index)=><div className="warning" key={index}>{warning.path} · {human(warning.code)}</div>)}
      </div>}
      <div className="actions">
        <button className="btn btn-ghost" disabled={!shown||!!busy||!canValidate||!patchText.trim()} onClick={()=>submit(false)}>Validate patch</button>
        <button className="btn btn-primary" disabled={!shown||!!busy||!canApply} onClick={()=>submit(true)}>Apply patch</button>
      </div>
    </section>}
  </div>;
}
