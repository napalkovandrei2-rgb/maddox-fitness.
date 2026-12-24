const modal=document.getElementById('registerModal');
const openers=document.querySelectorAll('.open-register');
const closeBtn=document.querySelector('.modal-close');
const nav=document.querySelector('.nav');
document.querySelector('.menu-toggle').addEventListener('click',()=>nav.classList.toggle('show'));
nav.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>nav.classList.remove('show')));
function openModal(){modal.classList.add('open');modal.setAttribute('aria-hidden','false');document.body.style.overflow='hidden'}
function closeModal(){modal.classList.remove('open');modal.setAttribute('aria-hidden','true');document.body.style.overflow=''}
openers.forEach(b=>b.addEventListener('click',openModal));
closeBtn.addEventListener('click',closeModal);
document.querySelector('.modal-backdrop').addEventListener('click',closeModal);
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeModal()});
const phone=document.querySelector('input[name="phone"]');
phone.addEventListener('input',()=>{let v=phone.value.replace(/[^\d]/g,'');if(v.startsWith('8'))v='7'+v.slice(1);if(v.startsWith('7'))v=v.slice(0,11);if(v.length>1){let d=v.slice(1);phone.value='+7'+(d.length?' ('+d.slice(0,3):'')+(d.length>=3?') ':'')+d.slice(3,6)+(d.length>=6?'-':'')+d.slice(6,8)+(d.length>=8?'-':'')+d.slice(8,10)}else phone.value=v?'+7':''});
const form=document.getElementById('registrationForm');
const submit=form.querySelector('button[type="submit"]');
const success=document.getElementById('formSuccess');
form.addEventListener('submit',async e=>{
 e.preventDefault(); if(!form.reportValidity())return;
 const fd=new FormData(form);
 const payload={fullname:String(fd.get('fullname')||'').trim(),phone:String(fd.get('phone')||'').trim(),email:String(fd.get('email')||'').trim(),personalDataConsent:fd.get('personalDataConsent')==='on',marketingConsent:fd.get('marketingConsent')==='on'};
 submit.disabled=true;submit.textContent='ОТПРАВЛЯЕМ…';
 try{
  const response=await fetch('/api/applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||'Не удалось отправить заявку. Попробуйте ещё раз.');
  form.hidden=true;success.hidden=false;
  success.innerHTML='<strong>Заявка принята!</strong><p>Номер заявки: '+String(result.applicationId).replace(/[&<>"']/g,'')+'. Администратор свяжется с вами.</p>';
 }catch(err){alert(err.message||'Ошибка соединения. Попробуйте позже.');}
 finally{submit.disabled=false;submit.innerHTML='Отправить заявку ↗';}
});


// Public reviews are loaded from and saved to the persistent database.
const reviewList=document.getElementById('reviewList');
const reviewForm=document.getElementById('reviewForm');
const reviewMessage=document.getElementById('reviewMessage');
const escapeReview=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function loadReviews(){
 if(!reviewList)return;
 try{
  const response=await fetch('/api/reviews'),data=await response.json();
  if(!response.ok)throw new Error(data.error||'Ошибка загрузки');
  const items=data.reviews||[];
  reviewList.innerHTML=items.length?items.map(item=>{const rating=Math.max(0,Math.min(5,Number(item.rating)||0));return '<article class="review-card"><div class="review-card-top"><strong>'+escapeReview(item.name)+'</strong><span class="review-stars" aria-label="Оценка '+rating+' из 5">'+('★'.repeat(rating))+('☆'.repeat(5-rating))+'</span></div><p>'+escapeReview(item.text)+'</p><time>'+new Date(item.created_at).toLocaleDateString('ru-RU')+'</time></article>';}).join(''):'<p class="reviews-state">Пока отзывов нет. Будьте первым!</p>';
 }catch(error){reviewList.innerHTML='<p class="reviews-state">Не удалось загрузить отзывы. Попробуйте обновить страницу.</p>';console.error(error);}
}
reviewForm?.addEventListener('submit',async event=>{
 event.preventDefault();if(!reviewForm.reportValidity())return;
 const submit=reviewForm.querySelector('button[type="submit"]'),payload=Object.fromEntries(new FormData(reviewForm).entries());payload.rating=Number(payload.rating);
 submit.disabled=true;submit.textContent='СОХРАНЯЕМ…';reviewMessage.textContent='Сохраняем отзыв в базе данных…';
 try{
  const response=await fetch('/api/reviews',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),result=await response.json();
  if(!response.ok||!result.ok)throw new Error(result.error||'Не удалось сохранить отзыв');
  reviewForm.reset();reviewMessage.textContent='Спасибо! Ваш отзыв опубликован.';await loadReviews();
 }catch(error){reviewMessage.textContent=error.message||'Ошибка отправки. Попробуйте позже.';}
 finally{submit.disabled=false;submit.textContent='ОПУБЛИКОВАТЬ ОТЗЫВ ↗';}
});
loadReviews();


// Load administrator-managed content from the database.
const siteEsc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function loadEditableContent(){
 try{
  const r=await fetch('/api/site-content');if(!r.ok)return;const d=await r.json(),v=d.settings||{},items=d.items||[];
  if(v.club_name){document.querySelectorAll('.brand-name,footer .brand span:last-child').forEach(x=>x.textContent=v.club_name);}
  if(v.hero_title){const h=document.querySelector('.hero-content h1');if(h)h.textContent=v.hero_title;}
  if(v.hero_description){const p=document.querySelector('.hero-copy');if(p)p.textContent=v.hero_description;}
  const phone=document.querySelector('.contact-details .big-phone');if(phone&&v.phone){phone.textContent=v.phone;phone.href='tel:'+v.phone.replace(/[^+0-9]/g,'');}
  const address=[...document.querySelectorAll('.contact-details p')].find(x=>x.textContent.includes('Сыктывкар'));
  if(address&&v.address)address.textContent=v.address;
  const hours=document.querySelector('.opening-hours');if(hours&&v.opening_hours)hours.textContent=v.opening_hours;
  const email=[...document.querySelectorAll('.contact-details a')].find(x=>x.href.startsWith('mailto:'));if(email&&v.email){email.textContent=v.email;email.href='mailto:'+v.email;}
  const services=items.filter(x=>x.section==='services'),serviceList=document.querySelector('.service-list');
  if(serviceList&&services.length)serviceList.innerHTML=services.map((x,i)=>'<article><span>'+String(i+1).padStart(2,'0')+'</span><div><h3>'+siteEsc(x.title)+'</h3><p>'+siteEsc(x.description)+'</p></div><b>↗</b></article>').join('');
  const plans=items.filter(x=>x.section==='plans'),plansGrid=document.querySelector('.plans');
  if(plansGrid&&plans.length)plansGrid.innerHTML=plans.map((x,i)=>'<article class="plan '+(i===1?'featured':'')+'"><p class="plan-label">'+String(i+1).padStart(2,'0')+' / MADDOX</p><h3>'+siteEsc(x.title)+'</h3><p class="plan-price">'+siteEsc(x.price)+'</p><p>'+siteEsc(x.description)+'</p><button class="btn '+(i===1?'btn-accent':'btn-outline')+' open-register">Оформить ↗</button></article>').join('');
  const trainers=items.filter(x=>x.section==='trainers'),team=document.querySelector('.team-extra');
  if(team&&trainers.length)team.innerHTML='<div class="team-extra-heading"><p class="eyebrow">MADDOX / OUR TEAM</p><h3>НАША<br><span>КОМАНДА</span></h3></div>'+trainers.map(x=>'<div class="trainer-grid trainer-grid-extra"><div class="trainer-photo">'+(x.image_url?'<img src="'+siteEsc(x.image_url)+'" alt="'+siteEsc(x.title)+'" loading="lazy">':'')+'</div><div class="trainer-info"><p class="eyebrow">MADDOX / TRAINER</p><h2>'+siteEsc(x.title)+'</h2><p>'+siteEsc(x.description)+'</p><button class="btn btn-accent open-register">Записаться ↗</button></div></div>').join('');
  document.querySelectorAll('.open-register').forEach(b=>b.addEventListener('click',openModal));
 }catch(e){console.warn('Editable content could not be loaded',e);}
}
loadEditableContent();
