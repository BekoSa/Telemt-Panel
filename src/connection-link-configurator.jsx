import React, {useEffect, useMemo, useState} from 'react';
import {useReveal} from './privacy.jsx';
import control from './control.cjs';
import linkTools from './link-configurator.cjs';
import webTools from './web-runtime-tools.cjs';
import './user-ui.css';

const {
  parseConnectionLink,
  normalizeBaseSecret,
  buildConnectionLink,
  buildGeneralLinksPatch,
} = linkTools;
const {buildWebVhostPatch} = webTools;

const MODE_LABELS = {
  classic: 'Classic',
  secure: 'Secure (dd)',
  tls: 'TLS / FakeTLS (ee)',
  'web-plain': 'WEB plain',
  'web-dd': 'WEB dd',
};

function collectTemplates(user) {
  const out = [];
  for (const mode of ['classic', 'secure', 'tls']) {
    if(!Array.isArray(user?.links?.[mode])) continue;
    for (const [index, link] of user.links[mode].entries()) {
      try { parseConnectionLink(link); } catch { continue; }
      out.push({ id: `${mode}:${index}`, mode, link, label: `${MODE_LABELS[mode]} #${index + 1}` });
    }
  }
  return out;
}

function initialDraft(user) {
  const templates = collectTemplates(user);
  if (!templates.length) return { templates, sourceId: '', kind: 'classic', host: '', port: '', secret: '' };
  const first = templates[0];
  try {
    const parsed = parseConnectionLink(first.link);
    return {
      templates,
      sourceId: first.id,
      kind: first.mode,
      host: parsed.host,
      port: String(parsed.port),
      secret: first.mode === 'tls' ? parsed.rawSecret : parsed.baseSecret,
    };
  } catch {
    return { templates, sourceId: first.id, kind: first.mode, host: '', port: '', secret: '' };
  }
}

export default function ConnectionLinkConfigurator({ user, apiFn, onSaved, onSaving, blocked }) {
  const initial = useMemo(() => initialDraft(user), [user]);
  const templates = initial.templates;
  const hasTls = templates.some(t => t.mode === 'tls');
  const [sourceId, setSourceId] = useState(initial.sourceId);
  const [kind, setKind] = useState(initial.kind);
  const [host, setHost] = useState(initial.host);
  const [port, setPort] = useState(initial.port);
  const [secret, setSecret] = useState(initial.secret);
  const [shown,reveal]=useReveal();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const [copied, setCopied] = useState(false);
  const [telemt, setTelemt] = useState({
    loading: true,
    readOnly: false,
    revision: null,
    publicHost: '',
    publicPort: null,
    config: null,
    vhostIndex: null,
    error: null,
  });

  const webMode = kind === 'web-plain' || kind === 'web-dd';
  const vhosts = Array.isArray(telemt.config?.web?.vhosts) ? telemt.config.web.vhosts : [];

  const loadTelemtState = async () => {
    setTelemt(s => ({...s, loading: true, error: null}));
    try {
      const [config, health, discovery] = await Promise.all([
        apiFn('/config'),
        apiFn('/health').catch(() => null),
        apiFn('/capabilities').catch(e=>e.status===404?null:{data:null}),
      ]);
      const links = config?.data?.general?.links || {};
      const loadedVhosts = Array.isArray(config?.data?.web?.vhosts) ? config.data.web.vhosts : [];
      const matchedVhost = loadedVhosts.findIndex(v => v?.host === (initial.host || host));
      setTelemt({
        loading: false,
        readOnly: health?.data?.read_only !== false || (discovery!==null && !control.allowed(discovery.data,'config_patch')),
        revision: config?.revision || null,
        publicHost: links.public_host || '',
        publicPort: links.public_port ?? null,
        config: config?.data || {},
        vhostIndex: matchedVhost >= 0 ? matchedVhost : (loadedVhosts.length ? 0 : null),
        error: null,
      });
      setHost(value => value || links.public_host || loadedVhosts[0]?.host || '');
      setPort(value => value || String(links.public_port || 443));
    } catch (e) {
      setTelemt(s => ({...s, loading: false, readOnly:true, error: e.message || 'Config API unavailable'}));
    }
  };

  useEffect(() => {
    loadTelemtState();
    // apiFn is the stable panel API helper; user change remounts this draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.username]);

  const target = vhosts[telemt.vhostIndex];
  const previewOnly = Boolean(target?.hosts || target?.host?.includes('*'));
  const basePath = webMode ? target?.base_path || '' : '';
  const generated = useMemo(() => {
    if(webMode && telemt.loading) return {value:'',error:'Checking WEB path…'};
    try {
      return { value: buildConnectionLink({ kind, host, port: webMode ? 443 : port, secret, basePath }), error: null };
    } catch (e) {
      return { value: '', error: e.message };
    }
  }, [kind, host, port, secret, webMode, basePath, telemt.loading]);

  const applyTemplate = (id) => {
    const template = templates.find(t => t.id === id);
    setSourceId(id);
    setMessage(null);
    if (!template) return;
    try {
      const parsed = parseConnectionLink(template.link);
      setHost(parsed.host);
      setPort(String(parsed.port));
      setKind(template.mode);
      setSecret(template.mode === 'tls' ? parsed.rawSecret : parsed.baseSecret);
    } catch (e) {
      setMessage({ok: false, text: e.message});
    }
  };

  const changeKind = (nextKind) => {
    setMessage(null);
    if (nextKind === 'tls') {
      const tlsTemplate = templates.find(t => t.mode === 'tls');
      if (!tlsTemplate) return;
      try {
        const parsed = parseConnectionLink(tlsTemplate.link);
        setSecret(parsed.rawSecret);
      } catch (e) {
        setMessage({ok: false, text: e.message});
        return;
      }
    } else {
      try { setSecret(normalizeBaseSecret(secret)); }
      catch {
        const fallback = templates.find(t => t.mode !== 'tls') || templates[0];
        if (fallback) {
          try { setSecret(parseConnectionLink(fallback.link).baseSecret); } catch {}
        }
      }
    }
    if (!webMode && nextKind.startsWith('web-') && target) {
      setHost(target.host || target.hosts?.[0] || '');
    }
    setKind(nextKind);
  };

  const reset = () => {
    if (sourceId) applyTemplate(sourceId);
    else {
      setKind('classic');
      setHost(telemt.publicHost || vhosts[telemt.vhostIndex]?.host || '');
      setPort(String(telemt.publicPort || 443));
      setSecret('');
      setMessage(null);
    }
  };

  const copy = async () => {
    if (!generated.value) return;
    try {
      await navigator.clipboard.writeText(generated.value);
      setCopied(true);reveal(false);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setMessage({ok: false, text: 'Clipboard access failed'});
    }
  };

  const applyLocal = () => {
    if (generated.error) return setMessage({ok: false, text: generated.error});
    setMessage({ok: true, text: 'Local preview applied. Telemt configuration was not changed.'});
  };

  const saveToTelemt = async () => {
    if(saving||blocked) return;
    setSaving(true);onSaving(true);
    setMessage(null);
    try {
      let configSnapshot = telemt.config || {};
      let writeRevision = telemt.revision;
      let patch;
      let successText;
      if (webMode) {
        if (!writeRevision) throw new Error('Reload Telemt config before saving WEB vhost changes');
        patch = buildWebVhostPatch(configSnapshot, {
          vhostIndex: telemt.vhostIndex,
          host,
          username: user.username,
          secretMode: kind === 'web-dd' ? 'dd' : 'plain',
        });
        successText = 'Saved WEB host/profile mode to Telemt web.vhosts. The user secret itself was not changed.';
      } else {
        // Standard generated-link settings have no index target, so refresh them immediately before write.
        const current = await apiFn('/config');
        configSnapshot = current?.data || {};
        writeRevision = current?.revision || telemt.revision;
        patch = buildGeneralLinksPatch(host, port);
        successText = 'Saved to Telemt general.links. User links refreshed.';
      }
      if(!writeRevision) throw Error('Refresh configuration before saving');
      const saved = await apiFn('/config', 'PATCH', patch, writeRevision);
      const nextConfig = webMode
        ? {...configSnapshot, web:{...(configSnapshot.web || {}), vhosts:patch.web.vhosts}}
        : configSnapshot;
      setTelemt(s => ({
        ...s,
        revision: saved?.revision || writeRevision || s.revision,
        publicHost: webMode ? s.publicHost : host,
        publicPort: webMode ? s.publicPort : Number(port),
        config: nextConfig,
        error: null,
      }));
      setMessage({ok: true, text: successText});
      await onSaved?.();
    } catch (e) {
      const code = e.code || '';
      const text = code === 'revision_conflict'
        ? 'Telemt config changed concurrently. Reload the configurator and try again.'
        : code === 'read_only'
          ? 'Telemt Control API is read-only. Local link generation still works.'
          : code === 'field_not_editable' || code === 'section_not_editable'
            ? 'Connected Telemt does not allow this config field to be edited through the Control API.'
            : e.message;
      setMessage({ok: false, text});
      if (code === 'read_only' || code === 'revision_conflict') setTelemt(s => ({...s, readOnly: true}));
    } finally {
      setSaving(false);onSaving(false);
    }
  };

  const webTargetMissing = webMode && (!vhosts.length || telemt.vhostIndex === null || !vhosts[telemt.vhostIndex]);
  const webRevisionMissing = webMode && !telemt.revision;
  const saveDisabled = saving || telemt.loading || telemt.readOnly || webTargetMissing || webRevisionMissing;

  return (
    <div style={{borderTop:'1px solid var(--border)',paddingTop:14,marginTop:14}}>
      <div className="card-title" style={{justifyContent:'space-between',gap:10,flexWrap:'wrap'}}>
        <span>Link Configurator</span>
        <span className="badge badge-dim">manual · preview-safe</span>
      </div>
      <div style={{fontSize:11,color:'var(--text3)',marginBottom:12,lineHeight:1.5}}>
        Build a connection link without changing Telemt. Standard host/port or an existing WEB vhost/profile can optionally be persisted through the Control API.
      </div>

      <div className="form-row">
        <label className="form-label" htmlFor="link-source">Base link</label>
        <select id="link-source" className="form-input" value={sourceId} onChange={e=>applyTemplate(e.target.value)} disabled={!templates.length}>
          {!templates.length && <option value="">Manual (no generated user links available)</option>}
          {templates.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </div>

      <div className="form-row">
        <label className="form-label" htmlFor="link-kind">Output type</label>
        <select id="link-kind" className="form-input" value={kind} onChange={e=>changeKind(e.target.value)}>
          <option value="classic">Classic</option>
          <option value="secure">Secure (dd)</option>
          {hasTls && <option value="tls">TLS / FakeTLS (ee)</option>}
          <option value="web-plain">WEB plain</option>
          <option value="web-dd">WEB dd</option>
        </select>
      </div>

      <div className="link-endpoint">
        <div className="form-row">
          <label className="form-label" htmlFor="link-host">{webMode?'WEB hostname':'Host / IP'}</label>
          <input id="link-host" className="form-input mono" value={host} onChange={e=>setHost(e.target.value)} placeholder="proxy.example.com or 203.0.113.7" spellCheck={false}/>
        </div>
        <div className="form-row">
          <label className="form-label" htmlFor="link-port">Public port</label>
          <input id="link-port" className="form-input mono" value={webMode?'443 fixed':port} onChange={e=>setPort(e.target.value)} disabled={webMode} inputMode="numeric"/>
        </div>
      </div>

      <div className="form-row">
        <label className="form-label" htmlFor="link-secret">{kind==='tls'?'Encoded TLS secret':'Secret (32 hex)'}</label>
        <input id="link-secret" className="form-input mono" readOnly={!shown} value={shown?secret:secret?"••••••••":""} placeholder="Reveal to edit" onChange={e=>setSecret(e.target.value.trim())} autoComplete="off" spellCheck={false}/>
        {webMode && <div style={{fontSize:10,color:'var(--text3)',marginTop:5}}>WEB uses HTTPS on port 443; Telegram Desktop omits the port from WEB links. FakeTLS ee secrets are not valid for WEB. A working WEB link also requires a matching Telemt WEB profile for this user on the target host.</div>}
      </div>

      <div className="form-row">
        <label className="form-label" htmlFor="link-output">Generated link</label>
        <textarea id="link-output" className="form-input mono" rows={3} readOnly value={shown?generated.value:generated.value?"Link hidden":""} placeholder={generated.error || 'Complete the fields to generate a link'} style={{resize:'vertical',wordBreak:'break-all'}}/>
        {generated.error && <div style={{fontSize:10,color:'var(--err)',marginTop:5}}>{generated.error}</div>}
      </div>

      <div style={{display:'flex',gap:7,flexWrap:'wrap',marginBottom:12}}>
        <button className="btn btn-ghost" aria-pressed={shown} onClick={()=>reveal(!shown)}>{shown?'Hide':'Reveal'} secret and link</button>
        <button className="btn btn-primary btn-sm" onClick={copy} disabled={!generated.value}>{copied?'✓ Copied':'Copy link'}</button>
        <button className="btn btn-ghost btn-sm" onClick={applyLocal} disabled={!generated.value}>Apply locally</button>
        <button className="btn btn-ghost btn-sm" onClick={reset}>Reset from Telemt</button>
      </div>

      <div style={{border:'1px solid var(--border)',borderRadius:8,padding:10,background:'var(--bg2)'}}>
        <div style={{fontSize:10,textTransform:'uppercase',letterSpacing:'.06em',color:'var(--text3)',marginBottom:7}}>Telemt config persistence</div>
        <div style={{fontSize:11,color:'var(--text3)',lineHeight:1.5,marginBottom:8}}>
          {webMode
            ? <>Telemt exposes <code>web.vhosts</code> through <code>PATCH /v1/config</code>. Saving updates the selected existing vhost host and this user's <code>secret_mode</code>, while preserving its decoy and other profiles. The user secret is never changed here.</>
            : <>Saves only <code>general.links.public_host</code> and <code>public_port</code> for Classic/Secure/TLS links. It never changes listener/bind addresses or the user secret.</>}
        </div>
        {webMode&&<div className="form-row" style={{marginBottom:8}}>
          <label className="form-label" htmlFor="link-target">WEB vhost target</label>
          <select id="link-target" className="form-input" value={telemt.vhostIndex??''} onChange={e=>{
            const index=Number(e.target.value);
            setTelemt(s=>({...s,vhostIndex:index}));
            setHost(vhosts[index]?.host || vhosts[index]?.hosts?.[0] || '');
          }} disabled={!vhosts.length}>
            {!vhosts.length&&<option value="">No configured WEB vhosts</option>}
            {vhosts.map((v,i)=><option key={`${v.host||'vhost'}-${i}`} value={i}>{v.host||v.hosts?.join(', ')||`vhost #${i+1}`}</option>)}
          </select>
          {basePath && <div>WEB base path: <code>{basePath}</code></div>}
          {previewOnly && <div role="status">Preview only. Enter a concrete hostname. Edit grouped or wildcard selectors in Configuration.</div>}
          {!vhosts.length&&<div style={{fontSize:10,color:'var(--warn)',marginTop:5}}>A WEB vhost cannot be safely invented here because decoy/proxy policy is required. Create the vhost in Configuration first, then return here to bind this user/profile.</div>}
        </div>}
        <div style={{display:'flex',gap:7,alignItems:'center',flexWrap:'wrap'}}>
          <button className="btn btn-primary btn-sm" onClick={saveToTelemt} disabled={blocked || saveDisabled || (webMode && previewOnly)}>
            {saving?'Saving…':webMode?'Save WEB host/profile to Telemt':'Save public host/port to Telemt'}
          </button>
          {telemt.loading && <span className="last-upd">checking config…</span>}
          {!telemt.loading && telemt.readOnly && <span className="badge badge-warn">Config writes unavailable</span>}
          {webMode && !previewOnly && !telemt.readOnly && !webTargetMissing && !webRevisionMissing && <span className="badge badge-info">WEB config editable</span>}
          {webRevisionMissing && <span className="badge badge-warn">config revision unavailable</span>}
          {telemt.error && <span style={{fontSize:10,color:'var(--warn)'}}>{telemt.error}</span>}
        </div>
      </div>

      {message && <div className={message.ok?'success-box':'error-box'} style={{marginTop:10}}>{message.ok?'✓':'⚠'} {message.text}</div>}
    </div>
  );
}
