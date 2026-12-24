import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import links from './link-configurator.cjs';

export function useReveal() {
  const [shown,setShown]=useState(false);
  useEffect(()=>{
    if(!shown) return;
    const hide=()=>setShown(false);
    const timer=setTimeout(hide,30000);
    window.addEventListener('blur',hide);
    window.addEventListener('pagehide',hide);
    document.addEventListener('visibilitychange',hide);
    return ()=>{
      clearTimeout(timer);
      window.removeEventListener('blur',hide);
      window.removeEventListener('pagehide',hide);
      document.removeEventListener('visibilitychange',hide);
    };
  },[shown]);
  return [shown,setShown];
}

export function UserDialog({children,onClose,title,wide=false,busy=false}) {
  const ref=useRef(null);
  useLayoutEffect(()=>{
    const dialog=ref.current;
    const origin=document.activeElement;
    dialog.showModal();
    return ()=>{dialog.close();origin?.focus({preventScroll:true});};
  },[]);
  return <dialog ref={ref} className="modal" aria-label={title} style={{maxWidth:wide?700:520}}
    onCancel={event=>{event.preventDefault();if(!busy) onClose();}}>{children}</dialog>;
}

export function PrivateLink({value,label}) {
  const [shown,reveal]=useReveal();
  const [status,setStatus]=useState('');
  try { links.parseConnectionLink(value); }
  catch { return <div>{label} · Invalid link, copying disabled</div>; }
  async function copy(){
    try { await navigator.clipboard.writeText(value); setStatus('Copied'); }
    catch { setStatus('Clipboard unavailable'); }
  }
  return <div className="private-link">
    <strong>{label}</strong>
    <button className="btn btn-ghost" aria-pressed={shown} onClick={()=>reveal(!shown)}>{shown?'Hide':'Show'} link</button>
    <button className="btn btn-ghost" aria-label={'Copy '+label} onClick={copy}>Copy</button>
    <span role="status">{status}</span>
    {shown&&<code>{value}</code>}
  </div>;
}
