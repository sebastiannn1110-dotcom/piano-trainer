import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode, useEffect, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppOrientationShell, AppPortal, OrientationToggle } from "./app-orientation-shell";
import { setApplicationRotation } from "@/core/orientation/orientation";

beforeEach(()=>{vi.spyOn(window,"scrollTo").mockImplementation(()=>{});localStorage.clear();setApplicationRotation(false);});
afterEach(()=>{cleanup();setApplicationRotation(false);vi.restoreAllMocks();});
it("turns pages and portals without remounting or clearing child state",()=>{
 const mount=vi.fn(),unmount=vi.fn();
 function Session(){const[count,setCount]=useState(0);useEffect(()=>{mount();return unmount;},[]);return <><button onClick={()=>setCount(count+1)}>Intentos {count}</button><OrientationToggle/><AppPortal><span>Estado de la sesión</span></AppPortal></>;}
 render(<AppOrientationShell><Session/></AppOrientationShell>);
 fireEvent.click(screen.getByRole("button",{name:"Intentos 0"}));
 fireEvent.click(screen.getAllByRole("button",{name:"Girar 180°"})[0]!);
 expect(screen.getByRole("button",{name:"Intentos 1"})).toBeInTheDocument();
 expect(document.documentElement.dataset.pianoRotation).toBe("180");
 expect(screen.getByText("Estado de la sesión").closest('[data-orientation-frame]')).not.toBeNull();
 expect(mount).toHaveBeenCalledTimes(1);expect(unmount).not.toHaveBeenCalled();
 fireEvent.click(screen.getAllByRole("button",{name:"Volver a posición normal"})[0]!);
 expect(screen.getByRole("button",{name:"Intentos 1"})).toBeInTheDocument();
});

it("preserves children through Strict Mode setup/cleanup and repeated rotations",()=>{
 const mount=vi.fn(),unmount=vi.fn();
 function Child(){useEffect(()=>{mount();return unmount;},[]);return <input aria-label="Título local" defaultValue="Mi canción"/>;}
 const tree=render(<StrictMode><AppOrientationShell><Child/><OrientationToggle/></AppOrientationShell></StrictMode>);
 const field=screen.getByLabelText("Título local");fireEvent.change(field,{target:{value:"Mi edición"}});
 const mounts=mount.mock.calls.length,unmounts=unmount.mock.calls.length;
 fireEvent.click(screen.getAllByRole("button",{name:"Girar 180°"})[0]!);
 fireEvent.click(screen.getAllByRole("button",{name:"Volver a posición normal"})[0]!);
 expect(screen.getByLabelText("Título local")).toBe(field);expect(field).toHaveValue("Mi edición");
 expect(mount).toHaveBeenCalledTimes(mounts);expect(unmount).toHaveBeenCalledTimes(unmounts);
 tree.unmount();expect(unmount).toHaveBeenCalledTimes(unmounts+1);
});
