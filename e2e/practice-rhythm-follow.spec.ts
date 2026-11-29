import { expect, test, type Page } from "@playwright/test";
import { bootCascade } from "./helpers/cascade-midi";
import { openTechnicalPractice, showPracticeSettings } from "./helpers/navigation";

// Real OSMD, real transport, no MIDI: each measure contains a note and a long
// written rest, so following cannot depend on receiving a correct attack.
const score = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${Array.from({length:32},(_,i)=>`<measure number="${i+1}">${i===0?'<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><direction><sound tempo="240"/></direction>':''}<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note><note><rest/><duration>3</duration><type>half</type><dot/></note></measure>`).join("")}</part></score-partwise>`;

async function cursorVisible(page:Page) {
  await expect.poll(()=>page.locator("[data-score-scroll]").evaluate(el=>{
    const cursor=el.querySelector("[data-practice-cursor]")?.getBoundingClientRect(), frame=el.getBoundingClientRect();
    return !!cursor && cursor.left>=frame.left && cursor.right<=frame.right;
  })).toBe(true);
}

test("rhythm follows rests, manual exploration, resume, resize and rotated reduced motion",async({page})=>{
  test.setTimeout(90000);
  await page.setViewportSize({width:1366,height:768});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.route("**/scores/do-re-mi.musicxml",route=>route.fulfill({contentType:"application/xml",body:score}));
  await bootCascade(page);await openTechnicalPractice(page);
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
  await showPracticeSettings(page,"Práctica");
  await page.getByRole("combobox",{name:"Modo de práctica",exact:true}).selectOption("rhythm");
  await page.getByRole("button",{name:"Empezar",exact:true}).click();
  await expect(page.getByTestId("attempt-state")).toHaveAttribute("data-phase","running");
  const viewport=page.locator("[data-score-scroll]");
  await expect.poll(()=>viewport.evaluate(el=>el.scrollLeft),{timeout:20000}).toBeGreaterThan(400);
  await cursorVisible(page);
  await page.getByRole("button",{name:"Pausar",exact:true}).click();
  const box=(await viewport.boundingBox())!;
  await page.mouse.move(box.x+box.width*.55,box.y+box.height*.45);
  await page.mouse.down();await page.mouse.move(box.x+box.width*.8,box.y+box.height*.45,{steps:10});await page.mouse.up();
  await expect(viewport).toHaveAttribute("data-score-following","false");
  await expect(page.getByRole("button",{name:"Seguir práctica",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Reanudar",exact:true}).click();
  await expect(viewport).toHaveAttribute("data-score-following","true");await cursorVisible(page);
  await page.getByRole("button",{name:"Girar 180°"}).click();
  await page.setViewportSize({width:1024,height:768});await cursorVisible(page);
  await page.getByRole("button",{name:"Cascada",exact:true}).click();
  await page.getByRole("button",{name:"Partitura",exact:true}).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");await cursorVisible(page);
});
