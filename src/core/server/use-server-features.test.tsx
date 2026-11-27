import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useServerFeatures } from "./use-server-features";

afterEach(() => vi.restoreAllMocks());

describe("server feature discovery", () => {
  it.each([{audio:false,omr:false}, {audio:true,omr:true}])("reads runtime capabilities without enabling them optimistically", async features => {
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>(done => {resolve=done;});
    const fetch = vi.spyOn(globalThis, "fetch").mockReturnValue(pending);
    const {result,unmount} = renderHook(() => useServerFeatures());
    expect(result.current.features).toBeNull();
    await act(async () => resolve(Response.json({private:true,serverFeatures:features})));
    expect(result.current.features).toEqual(features);
    expect(fetch).toHaveBeenCalledWith("/api/access/status", expect.objectContaining({cache:"no-store"}));
    const signal=fetch.mock.calls[0]?.[1]?.signal;
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("keeps expensive operations disabled after failure and allows retry", async () => {
    const fetch=vi.spyOn(globalThis,"fetch").mockResolvedValueOnce(new Response("denied",{status:401})).mockResolvedValueOnce(Response.json({serverFeatures:{audio:true,omr:true}}));
    const {result}=renderHook(() => useServerFeatures());
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.features).toBeNull();
    await act(async () => result.current.retry());
    await waitFor(() => expect(result.current.features).toEqual({audio:true,omr:true}));
    expect(result.current.failed).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
