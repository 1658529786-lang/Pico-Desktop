const phones=['android','ios'];

export function phonePlatforms(needs,enabled){
  return phones.filter(p=>enabled.includes(p)&&(needs.includes('phone')||needs.includes(p)));
}

// The hardware inventory, detail cache and history are shared. Never let two
// writers race. A request for a fresh, full check (e.g. before using a device)
// must start after the request, even if an older scan is about to complete.
export class DeviceScans{
  constructor(enabled,scan,now=Date.now){
    this.enabled=enabled;
    this.scan=scan;
    this.now=now;
    this.times=new Map();
    this.revision=0;
  }
  get pending(){return this.next?.promise||this.active?.promise;}
  invalidate(){
    this.revision++;
    this.times.clear();
  }
  sampledAt(needs=[]){
    const targets=phonePlatforms(needs,this.enabled);
    return targets.length?Math.min(...targets.map(p=>this.times.get(p)||0)):undefined;
  }
  request(force=false,needs){
    // Omitted needs = normal inventory. An empty task selection has no phones.
    const full=needs===undefined;
    let targets=phonePlatforms(full?phones:needs,this.enabled);
    if(!full&&!force){
      const now=this.now();
      targets=targets.filter(p=>{
        const at=this.times.get(p);
        return !at||now<at||now-at>=5000;
      });
    }
    if(!full&&!targets.length)return Promise.resolve();
    const active=this.active;
    // A timer tick may skip a cycle. It must not widen a pending manual
    // refresh of one phone platform into a forced scan of both.
    if(active&&full&&!force&&(this.next||active.revision===this.revision))return this.pending;
    let joined;
    if(!full&&active&&active.revision===this.revision&&(!force||active.force)){
      const missing=targets.filter(p=>!active.targets.has(p));
      if(!missing.length)return active.promise;
      if(missing.length!==targets.length)joined=active.promise;
      targets=missing;
    }
    const batch=this.next??={...Promise.withResolvers(),targets:new Set(),full:false,force:false};
    for(const p of targets)batch.targets.add(p);
    batch.full||=full;
    batch.force||=force;
    if(!active)void this.drain();
    return joined?Promise.all([joined,batch.promise]).then(()=>{}):batch.promise;
  }
  async drain(){
    while(this.next){
      const batch=this.active=this.next;
      this.next=null;
      batch.revision=this.revision;
      try{
        const at=await this.scan(batch.force,batch.full?undefined:[...batch.targets]);
        if(at&&batch.revision===this.revision)for(const p of batch.targets)this.times.set(p,at);
        batch.resolve();
      }catch(error){batch.reject(error);}
      finally{this.active=null;}
    }
  }
}
