import {inverseHalfTurnRect} from "@/core/orientation/orientation";
import { describe, expect, it, vi } from "vitest";
import { KeyboardGeometryStore, projectKeyboardGeometry } from "./keyboard-geometry-store";

const measurement = { viewportLeft: 10, viewportWidth: 1040, keysTop: 400, bedLeft: 10, bedWidth: 1040, scrollLeft: 0 };

describe("the keyboard and cascade share the same white/black geometry", () => {
  it("disconnects gesture forwarding safely when Strict Mode replaces the viewport", () => {
    const store = new KeyboardGeometryStore();
    const oldScroll = vi.fn(), activeScroll = vi.fn();
    const stopOld = store.bindPanHandler(oldScroll);
    const stopActive = store.bindPanHandler(activeScroll);
    stopOld();
    store.panBy(70);
    expect(oldScroll).not.toHaveBeenCalled();
    expect(activeScroll).toHaveBeenCalledWith(70);
    stopActive(); stopActive();
    store.panBy(-25);
    expect(activeScroll).toHaveBeenCalledTimes(1);
  });
  it("places A0, C4, C#4 and C8 at real piano centers rather than 88 equal columns", () => {
    const geometry = projectKeyboardGeometry(measurement);
    const keys = new Map(geometry.keys.map(key => [key.midiNumber, key]));
    expect(keys.size).toBe(88);
    expect(keys.get(21)?.center).toBeCloseTo(20, 5);
    expect(keys.get(60)?.center).toBeCloseTo(480, 5);
    expect(keys.get(61)?.center).toBeCloseTo(490, 5);
    expect(keys.get(108)?.center).toBeCloseTo(1040, 5);
    expect(keys.get(61)?.width).toBeCloseTo(12.4, 5);
    expect(keys.get(60)?.width).toBeCloseTo(20, 5);
  });

  it("keeps sharps, flats and all extremes aligned through resize and horizontal pan", () => {
    const original = projectKeyboardGeometry(measurement);
    const expanded = projectKeyboardGeometry({ ...measurement, bedWidth: 2080 });
    const scrolled = projectKeyboardGeometry({ ...measurement, bedWidth: 2080, bedLeft: -390, scrollLeft: 400 });
    for (let i = 0; i < 88; i++) {
      expect(expanded.keys[i]!.center - 10).toBeCloseTo((original.keys[i]!.center - 10) * 2, 5);
      expect(scrolled.keys[i]!.center).toBeCloseTo(expanded.keys[i]!.center - 400, 5);
      expect(scrolled.keys[i]!.width).toBe(expanded.keys[i]!.width);
    }
  });

  it("publishes only geometry changes and unsubscribe is safe under remount", () => {
    const store = new KeyboardGeometryStore();
    const notify = vi.fn();
    const stop = store.subscribe(notify);
    expect(store.getServerSnapshot()).toBeNull();
    store.update(measurement);
    store.update(measurement);
    expect(notify).toHaveBeenCalledTimes(1);
    stop(); stop();
    store.update({ ...measurement, keysTop: 500 });
    expect(notify).toHaveBeenCalledTimes(1);
    const stopAgain = store.subscribe(notify);
    store.update({ ...measurement, viewportWidth: 600 });
    expect(notify).toHaveBeenCalledTimes(2);
    stopAgain();
  });
});


it("projects every real key identically from a 180-degree measurement",()=>{
 const frame={left:0,top:0,right:1366,bottom:768,width:1366,height:768};
 const bed={left:-350,top:600,right:1730,bottom:740,width:2080,height:140};
 const measured=inverseHalfTurnRect(bed,frame);
 const recovered=inverseHalfTurnRect(measured,frame);
 const expected=projectKeyboardGeometry({...measurement,bedLeft:bed.left,bedWidth:bed.width,keysTop:bed.top});
 const actual=projectKeyboardGeometry({...measurement,bedLeft:recovered.left,bedWidth:recovered.width,keysTop:recovered.top});
 expect(actual).toEqual(expected);
 expect(actual.keys.map(key=>key.midiNumber)).toEqual(Array.from({length:88},(_,i)=>21+i));
});
