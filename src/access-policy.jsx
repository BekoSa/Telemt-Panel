import React,{useState} from 'react';
import control from './control.cjs';
const {scalarFields,modes,policyPatch}=control;
const format=value=>value==null?'—':String(value).replaceAll('_',' ');

export default function AccessPolicy({policy,editable,busy,save}) {
  const {desired,effective,published_match,apply_mode,subsystem_convergence}=policy;
  const [draft,setDraft]=useState(desired);
  const [cidr,setCidr]=useState('');
  const [notice,setNotice]=useState('');
  const rates=draft.cidr_rate_limits;
  const update=(key,value)=>setDraft({...draft,[key]:value});
  const add=()=>{
    const key=cidr.trim();
    if(!/^(?:[0-9a-f:.]+|\*[46]?)\/\d{1,3}$/i.test(key) || Object.hasOwn(rates,key)){
      setNotice('Enter a unique CIDR or template, for example 192.0.2.0/24 or *4/24.');
      return;
    }
    update('cidr_rate_limits',{...rates,[key]:{up_bps:'',down_bps:'0'}});
    setCidr('');setNotice('');
  };
  let patch,error;
  try { patch=policyPatch(desired,draft); } catch(e) { error=e.message; }
  const dirty=patch&&Object.keys(patch).length>0;
  return <section className="card">
    <h2>Access policy</h2>
    <p>{published_match===true?'Published values match':published_match===false?'Publication pending':'Publication unknown'} · {format(apply_mode)} · Subsystem convergence {format(subsystem_convergence)}</p>
    <p>Inherited limits per user. Zero disables a limit. Reset removes the override on save.</p>
    {!editable&&<p className="warning">View only. Editing needs a writable policy operation, matching schema and current revisions.</p>}
    <fieldset disabled={busy||!editable}>
      <div className="policy-grid">
        {Object.entries(scalarFields).map(([key,title])=><div key={key} className="policy-field">
          <label htmlFor={key}>{title}</label>
          <div className="actions">
            {key==='user_max_unique_ips_mode'
              ? <select id={key} className="form-input" value={draft[key]??''} onChange={e=>update(key,e.target.value)}>
                {draft[key]===null&&<option value="" disabled>Default</option>}
                {modes.map(mode=><option key={mode} value={mode}>{format(mode)}</option>)}
              </select>
              : <input id={key} className="form-input" inputMode="numeric" placeholder="Default" value={draft[key]??''} onChange={e=>update(key,e.target.value)}/>}
            <button className="btn btn-ghost" aria-label={'Reset '+title} onClick={()=>update(key,null)}>Reset</button>
          </div>
          <small>Saved {format(desired[key])} · Published {format(effective[key])}</small>
        </div>)}
      </div>
      <h3>CIDR rate limits</h3>
      <p>Bits per second. Zero means unlimited in one direction. Telemt validates network prefixes.</p>
      {!Object.keys(rates).length&&<p>No desired rules.</p>}
      {Object.entries(rates).map(([key,row])=><div key={key} className="rate">
        <code>{key}</code>
        {['up_bps','down_bps'].map(dir=><label key={dir}>{dir==='up_bps'?'Upload':'Download'} (bps)
          <input aria-label={key+' '+dir} className="form-input" inputMode="numeric" value={row[dir]}
            onChange={e=>update('cidr_rate_limits',{...rates,[key]:{...row,[dir]:e.target.value}})}/>
        </label>)}
        <button className="btn btn-danger" aria-label={'Remove '+key} onClick={()=>{
          const next={...rates};delete next[key];update('cidr_rate_limits',next);
        }}>Remove</button>
      </div>)}
      <div className="actions">
        <input aria-label="New CIDR" className="form-input" value={cidr} placeholder="192.0.2.0/24" onChange={e=>setCidr(e.target.value)}/>
        <button className="btn btn-ghost" onClick={add}>Add rule</button>
      </div>
      {(notice||error)&&<p role="alert" className="warning">{notice||error}</p>}
      <details><summary>Published rules ({Object.keys(effective.cidr_rate_limits).length})</summary>
        {Object.entries(effective.cidr_rate_limits).map(([key,row])=><p key={key}>{key} · Up {row.up_bps} / Down {row.down_bps} bps</p>)}
      </details>
      {dirty&&<div className="review"><strong>Pending changes</strong>
        {Object.entries(patch).map(([key,value])=>key==='cidr_rate_limits'
          ?Object.entries(value).map(([prefix,rate])=><div key={prefix}>{prefix} · {rate?'Up '+rate.up_bps+' / Down '+rate.down_bps+' bps':'Remove rule'}</div>)
          :<div key={key}>{scalarFields[key]} → {value===null?'Restore default':format(value)}</div>)}
      </div>}
      <div className="actions">
        <button className="btn btn-primary" disabled={!dirty||!!cidr.trim()} onClick={()=>save(patch)}>Save policy</button>
        <button className="btn btn-ghost" onClick={()=>{setDraft(desired);setCidr('');setNotice('');}}>Discard edits</button>
      </div>
    </fieldset>
  </section>;
}
