import { chromium } from '@playwright/test';
import { writeFile, mkdir } from 'node:fs/promises';
const browser = await chromium.launch({headless:true});
const page = await browser.newPage({viewport:{width:1366,height:768}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto('http://127.0.0.1:3000',{timeout:60000});
await page.getByRole('heading',{name:'Paseo de cinco notas',exact:true,level:3}).waitFor({timeout:60000});
await page.screenshot({path:'docs/redesign-evidence/learn-1366.png',fullPage:true});
if (process.argv.includes('--overview')) {
 await page.getByRole('navigation',{name:'Navegación principal'}).getByRole('button',{name:'Biblioteca',exact:true}).click();
 await page.getByRole('button',{name:'Objetivos personales',exact:true}).click();
 await page.getByTestId('personal-target-card').waitFor();
 await page.screenshot({path:'docs/redesign-evidence/library-personal-target.png',fullPage:true});
 console.log(JSON.stringify({errors,target:await page.getByTestId('personal-target-card').innerText()}));
 await browser.close(); process.exit(0);
}

await page.getByRole('article').filter({has:page.getByRole('heading',{name:'Paseo de cinco notas',exact:true,level:3})}).getByRole('button',{name:'Practicar',exact:true}).click();
await page.locator('[data-score-scroll] svg').first().waitFor({timeout:60000});
await page.waitForTimeout(1500);
const geometry=[];
for(const [width,height] of [[1366,768],[1280,720],[834,1112],[390,844]]) {
 await page.setViewportSize({width,height}); await page.waitForTimeout(600);
 for(const theme of ['light','dark']) {
  await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;localStorage.setItem('piano-trainer.theme',theme);window.dispatchEvent(new StorageEvent('storage',{key:'piano-trainer.theme',newValue:theme}));},theme);
  await page.waitForTimeout(500);
  await page.screenshot({path:`docs/redesign-evidence/practice-${width}-${theme}.png`});
  geometry.push({width,height,theme,rects:await page.locator('[data-score-scroll],[data-testid="virtual-keyboard"],[aria-label="Controles de práctica"]').evaluateAll(els=>els.map(el=>({label:el.getAttribute('data-testid')??el.getAttribute('aria-label')??'score',rect:el.getBoundingClientRect().toJSON()}))),scroll:await page.evaluate(()=>({x:scrollX,y:scrollY,body:document.body.scrollHeight}))});
 }
}
await mkdir('docs/redesign-evidence',{recursive:true});
await writeFile('docs/redesign-evidence/geometry.json',JSON.stringify({geometry,errors},null,2));
console.log(JSON.stringify({geometry,errors}));
await browser.close();
