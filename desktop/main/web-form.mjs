// Authenticate only in the top-level document at the registered HTTPS entry.
// Inspect and populate in the same renderer turn. Never fill external SSO pages,
// solve a challenge, guess a username, click a consent box or retry a password.
export async function submitBrowserLogin(page,entry,login){
  const original=new URL(entry);
  const eligible=href=>{
    const current=URL.parse(href);
    return current&&current.origin===original.origin&&current.protocol==='https:'&&
      !current.username&&!current.password;
  };
  if(!eligible(page.url())||!login?.username||!login.password)return 'manual';
  await page.locator('input[type=password]:visible').first().waitFor({state:'visible',timeout:8000}).catch(()=>{});
  if(!eligible(page.url()))return 'manual';
  const outcome=await page.evaluate(({origin,username,password})=>{
    if(location.origin!==origin||location.protocol!=='https:'||window.top!==window)return 'manual';
    const visible=e=>e&&!e.disabled&&e.getClientRects().length&&getComputedStyle(e).visibility==='visible';
    const many=(el,selector)=>[...el.querySelectorAll(selector)].filter(visible);
    const challenge=()=>many(document,'iframe,[class*="captcha" i],[id*="captcha" i],[class*="slider" i],[class*="verify-code" i],input[autocomplete="one-time-code"]').length||
      /滑块|拖动.*验证|验证码|短信校验|人机验证|扫码登录中|安全验证/.test(document.body.innerText);
    const passwords=many(document,'input[type=password]');
    if(passwords.length!==1||challenge())return 'manual';
    const pass=passwords[0],form=pass.form||pass.closest('form,[role="form"]');
    if(!form||form.method==='get'&&(form.hasAttribute('action')||pass.name)||pass.readOnly||pass.value||form.target||new URL(form.action||location.href,location.href).origin!==origin)return 'manual';
    const users=many(form,'input:not([type]),input[type=text],input[type=tel],input[type=email]');
    const buttons=many(form,'button,[role=button],input[type=submit]').filter(el=>/^(?:登录|登入|login|signin)$/i.test((el.innerText||el.value||'').replace(/\s+/g,'').trim()));
    if(users.length!==1||buttons.length!==1||users[0].readOnly||users[0].value&&users[0].value!==username||
      buttons[0].hasAttribute('formmethod')||buttons[0].hasAttribute('formaction')||buttons[0].form&&buttons[0].form!==form||form.querySelector('input[type=checkbox][required]:not(:checked)'))return 'manual';
    const put=(field,value)=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,value);
      field.dispatchEvent(new Event('input',{bubbles:true}));
      field.dispatchEvent(new Event('change',{bubbles:true}));
    };
    put(users[0],username);
    if(!pass.isConnected||challenge()||location.origin!==origin)return 'manual';
    put(pass,password);
    if(!buttons[0].isConnected||challenge()||location.origin!==origin||new URL(form.action||location.href,location.href).origin!==origin){
      put(pass,'');return 'manual';
    }
    buttons[0].click();
    return 'submitted';
  },{origin:original.origin,username:login.username,password:login.password}).catch(()=>'manual');
  return outcome==='submitted'?outcome:'manual';
}
