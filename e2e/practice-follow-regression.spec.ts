import {mkdirSync} from "node:fs";
import { expect, test } from "@playwright/test";
import { bootCascade, emitCascadeMidi, expectedCascadeNotes } from "./helpers/cascade-midi";

const longScore = `<?xml version="1.0"?><score-partwise version="4.0"><work><work-title>Recorrido largo</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${Array.from({length:32},(_,i)=>`<measure number="${i+1}">${i===0?'<attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>':''}${["C","D","E","F"].map(step=>`<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>`).join("")}</measure>`).join("")}</part></score-partwise>`;

test("a click without exploration keeps a long real OSMD target visible after MIDI advances",async({page})=>{
  test.setTimeout(90_000);
  await page.setViewportSize({width:1366,height:768});
  await page.route("**/scores/do-re-mi.musicxml",route=>route.fulfill({contentType:"application/xml",body:longScore}));
  await bootCascade(page);
  await page.getByRole("navigation",{name:"Navegación principal"}).getByRole("button",{name:"Biblioteca",exact:true}).click();
  await page.getByText("Ejercicios técnicos anteriores · práctica libre",{exact:true}).click();
  await page.getByRole("button",{name:"Ejercicio de prueba — Do Re Mi",exact:true}).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
  const start=page.getByRole("button",{name:/^(Empezar|Activar evaluación)$/});
  if(await start.isVisible())await start.click();
  await expect(page.getByTestId("attempt-state")).toHaveAttribute("data-phase","running");
  const viewport=page.locator("[data-score-scroll]");
  await viewport.click({position:{x:80,y:70}});
  const before=await viewport.evaluate(el=>el.scrollLeft);
  for(let index=0;index<44;index++){
    const position=await page.getByTestId("score-position").textContent();
    const notes=await expectedCascadeNotes(page);
    expect(notes.length).toBeGreaterThan(0);
    await emitCascadeMidi(page,notes.flatMap(note=>[[0x90,note,90],[0x80,note,0]]));
    await expect(page.getByTestId("score-position")).not.toHaveText(position!);
  }
  await expect.poll(()=>viewport.evaluate(el=>el.scrollLeft)).toBeGreaterThan(before+300);
  await expect.poll(()=>viewport.evaluate(el=>{
    const cursor=el.querySelector("[data-practice-cursor]")!.getBoundingClientRect(),frame=el.getBoundingClientRect();
    return cursor.left>=frame.left+1 && cursor.right<=frame.right-1;
  })).toBe(true);
  mkdirSync("docs/practice-evidence",{recursive:true});await page.screenshot({path:"docs/practice-evidence/follow-laptop.png"});
});
