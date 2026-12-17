import React,{useEffect,useRef} from 'react';
import {topPath,bottomPath,diamond,markFrame,idleDelay,idlePose,wiggle,markTransition} from './mark-motion.mjs';

export function IslandMark({size,motion,sleeping}){
  const logo=useRef(null),up=useRef(null),down=useRef(null);
  useEffect(()=>{
    const island=logo.current.closest('.island,.hud-sample');
    const reduce=window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer,raf,pose=idlePose(0),inside=false;
    const stop=()=>{clearTimeout(timer);cancelAnimationFrame(raf);};
    const draw=next=>{
      pose=next;
      up.current.setAttribute('d',markFrame(pose.open,pose.angle,1));
      down.current.setAttribute('d',markFrame(pose.open,pose.angle,-1));
    };
    const enabled=()=>motion!==false&&!reduce.matches&&!document.hidden;
    function animate(at,done){
      stop();
      const start=performance.now();
      const frame=now=>{
        const elapsed=Math.max(0,now-start);
        draw(at(elapsed));
        if(done?.(elapsed))idle();
        else raf=requestAnimationFrame(frame);
      };
      raf=requestAnimationFrame(frame);
    }
    function idle(){
      stop();draw(idlePose(0));
      if(enabled()&&!inside)timer=setTimeout(()=>animate(idlePose,t=>t>=wiggle),idleDelay);
    }
    const change=hover=>{
      inside=hover;
      if(!enabled())return idle();
      animate(markTransition(pose,inside),()=>!inside&&pose.open===0&&pose.angle===0);
    };
    const enter=()=>change(true),leave=()=>change(false),sync=()=>change(island.matches(':hover'));
    island.addEventListener('pointerenter',enter);
    island.addEventListener('pointerleave',leave);
    document.addEventListener('visibilitychange',sync);
    reduce.addEventListener('change',sync);
    sync();
    return ()=>{
      stop();
      island.removeEventListener('pointerenter',enter);
      island.removeEventListener('pointerleave',leave);
      document.removeEventListener('visibilitychange',sync);
      reduce.removeEventListener('change',sync);
    };
  },[motion]);
  return <span className="island-mark" ref={logo} aria-hidden="true">
    <svg viewBox="0 0 64 64" width={size} height={size} fill="white" className="island-glyph">
      <rect width="64" height="64" rx="16" fill="black"/>
      <path ref={up} d={topPath}/><path ref={down} d={bottomPath}/>
      <path d={diamond} stroke="black" strokeWidth="3.75" strokeLinejoin="round" paintOrder="stroke fill"/>
    </svg>
    {sleeping&&<span className="island-sleep">
      <svg width="24" height="25" viewBox="0 0 24 25" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path strokeWidth="1.23" d="M1 16h3.9L1 19.47h3.9"/>
        <path strokeWidth="1.45" d="M7 11.5h5.4L7 16.3h5.4"/>
        <path strokeWidth="1.68" d="M14.5 4.7h7.1L14.5 11h7.1"/>
      </svg>
    </span>}
  </span>;
}
