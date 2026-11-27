import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inverseHalfTurnRect, isApplicationRotated, logicalClientRect, logicalPointerDelta, ORIENTATION_EVENT, ORIENTATION_STORAGE_KEY, setApplicationRotation } from "./orientation";

beforeEach(() => {vi.spyOn(window,"scrollTo").mockImplementation(() => {});localStorage.clear();document.documentElement.dataset.pianoRotation="0";});
afterEach(() => {setApplicationRotation(false);document.body.innerHTML="";vi.restoreAllMocks();});
const frame={left:20,top:30,right:1020,bottom:730,width:1000,height:700};
const rect={left:100,top:150,right:140,bottom:190,width:40,height:40};
describe("application half-turn coordinates",()=>{
 it("inverts both axes once around the viewport, retaining subpixels and size",()=>{
  const projected=inverseHalfTurnRect(rect,frame);
  expect(projected).toEqual({left:900,right:940,top:570,bottom:610,width:40,height:40});
  expect(inverseHalfTurnRect(projected,frame)).toEqual(rect);
 });
 it("maps measured screen rectangles back to the shared keyboard/canvas space",()=>{
  document.body.innerHTML='<div data-orientation-frame="true"><span id="target"></span></div>';
  const root=document.body.firstElementChild!,target=document.getElementById("target")!;
  vi.spyOn(root,"getBoundingClientRect").mockReturnValue(frame as DOMRect);
  vi.spyOn(target,"getBoundingClientRect").mockReturnValue(rect as DOMRect);
  expect(logicalClientRect(target)).toEqual(rect);
  setApplicationRotation(true);
  expect(logicalClientRect(target)).toEqual(inverseHalfTurnRect(rect,frame));
  expect(logicalPointerDelta(24)).toBe(-24);
 });
 it("transfers long-page scrolling to the viewport scroller without touching musical state",()=>{
  document.body.innerHTML='<div data-orientation-scroll="true"></div>';
  const scroller=document.body.firstElementChild as HTMLElement;
  vi.spyOn(window,"scrollY","get").mockReturnValue(420);
  const notify=vi.fn();window.addEventListener(ORIENTATION_EVENT,notify);
  setApplicationRotation(true);
  expect(scroller.scrollTop).toBe(420);expect(isApplicationRotated()).toBe(true);
  expect(localStorage.getItem(ORIENTATION_STORAGE_KEY)).toBe("180");
  scroller.scrollTop=760;setApplicationRotation(false);
  expect(window.scrollTo).toHaveBeenLastCalledWith({left:0,top:760,behavior:"instant"});
  expect(notify).toHaveBeenCalledTimes(2);
  window.removeEventListener(ORIENTATION_EVENT,notify);
 });
 it("keeps the preference usable when browser storage refuses writes",()=>{
  vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw new Error("blocked");});
  expect(()=>setApplicationRotation(true)).not.toThrow();expect(isApplicationRotated()).toBe(true);
 });
});
