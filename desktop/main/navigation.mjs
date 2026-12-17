import {targetFor} from '../shared/attention.mjs';
import {noticeRoute} from './notifications.mjs';

// A toast can arrive before the project is scanned, or just as Chromium
// reloads. Keep the last click until that renderer acknowledges its route.
export class DesktopNavigation {
  constructor({read,send,reveal,clock=Date.now}){
    this.read=read;this.send=send;this.reveal=reveal;this.clock=clock;
    this.sequence=0;this.ready=false;
  }
  activate(tag){
    this.queue({tag});
    this.reveal?.();
  }
  queue(route){
    clearTimeout(this.timer);
    this.pending={route,navId:++this.sequence,at:this.clock()};
    this.flush();
  }
  loading(){
    this.ready=false;
    if(this.pending)this.pending.sent=false;
    clearTimeout(this.timer);
  }
  connected(){this.ready=true;this.flush();}
  acknowledged(id){
    if(this.pending?.navId!==id)return;
    this.pending=null;
    clearTimeout(this.timer);
  }
  flush(state){
    const p=this.pending;
    if(!this.ready||!p||p.sent)return;
    state??=this.read();
    if(!state)return;
    let r=p.route;
    if(r.tag)r=noticeRoute(state,r.tag);
    else if(r.page==='tasks'&&r.id){
      r={...targetFor(state,r.job?{jobId:r.id}:{taskId:r.id}),fromNotice:true};
    }
    if(!r)return this.acknowledged(p.navId);
    const remaining=8000-(this.clock()-p.at);
    if(r.expired&&state.config&&state.scanning&&remaining>0){
      clearTimeout(this.timer);
      this.timer=setTimeout(()=>this.flush(),remaining);
      this.timer.unref?.();
      return;
    }
    clearTimeout(this.timer);
    p.sent=true;
    this.send({...r,navId:p.navId});
  }
}
