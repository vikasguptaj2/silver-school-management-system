import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api';

describe('API client auth request generation & stale 401 guard', () => {
  let dispatchedEvents: string[];
  let mockWindow: {
    dispatchEvent: (event: Event) => boolean;
    addEventListener: () => void;
    removeEventListener: () => void;
  };

  beforeEach(() => {
    api.advanceAuthRequestGeneration(true);
    dispatchedEvents = [];
    mockWindow = {
      dispatchEvent: vi.fn((event: Event) => {
        dispatchedEvents.push(event.type);
        return true;
      }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('window', mockWindow);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('ignores obsolete HTTP 401 responses after auth generation advances (prevents account-switch session wipe)', async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    // Start request under previous session generation
    const stalePromise = api.students.getHistory('student-prev');

    // Simulate logout -> parent login advancing auth generation while prior request is in flight
    api.advanceAuthRequestGeneration(false);

    resolveFetch(
      new Response(
        JSON.stringify({
          success: false,
          error: { code: 'AUTH_REQUIRED', message: 'Authentication required' },
        }),
        { status: 401, headers: { 'content-type': 'application/json' } }
      )
    );

    await expect(stalePromise).rejects.toThrow(/Authentication required/i);
    expect(dispatchedEvents).not.toContain('auth-session-expired');
  });

  it('dispatches auth-session-expired for current-generation HTTP 401 responses', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          success: false,
          error: { code: 'AUTH_REQUIRED', message: 'Session expired' },
        }),
        { status: 401, headers: { 'content-type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.students.getHistory('student-active')).rejects.toThrow(/Session expired/i);
    expect(dispatchedEvents).toEqual(['auth-session-expired']);
  });

  it('aborts pending authenticated requests on generation advance while sparing public requests', async () => {
    const capturedSignals: Record<string, AbortSignal | null | undefined> = {};
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      capturedSignals[url] = init?.signal;
      return new Promise<Response>(() => {
        // Keep pending cleanly to verify AbortSignal behavior
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    void api.guardians.myChildren();
    void api.notices.listPublic();

    const guardianKey = Object.keys(capturedSignals).find((u) => u.endsWith('/guardians'));
    const publicKey = Object.keys(capturedSignals).find((u) => u.endsWith('/notices/public'));
    expect(guardianKey).toBeTruthy();
    expect(publicKey).toBeTruthy();
    expect(capturedSignals[guardianKey!]?.aborted).toBe(false);
    expect(capturedSignals[publicKey!]?.aborted).toBe(false);

    api.advanceAuthRequestGeneration(true);

    expect(capturedSignals[guardianKey!]?.aborted).toBe(true);
    expect(capturedSignals[publicKey!]?.aborted).toBe(false);
  });

  it('suppresses auth-session-expired if an active request was aborted via AbortController before settling with 401', async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const callerController = new AbortController();
    const abortedPromise = api.students.getHistory('student-aborted', callerController.signal);
    callerController.abort();

    resolveFetch(
      new Response(
        JSON.stringify({
          success: false,
          error: { code: 'AUTH_REQUIRED', message: 'Aborted auth' },
        }),
        { status: 401, headers: { 'content-type': 'application/json' } }
      )
    );

    await expect(abortedPromise).rejects.toThrow(/Aborted auth/i);
    expect(dispatchedEvents).not.toContain('auth-session-expired');
  });

  it('advances auth generation and aborts in-flight calls when sms-auth-context-changed fires on window', async () => {
    vi.resetModules();
    const listeners = new Map<string, Set<EventListener>>();
    const eventWindow = {
      addEventListener: vi.fn((type: string, cb: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: EventListener) => {
        listeners.get(type)?.delete(cb);
      }),
      dispatchEvent: vi.fn((event: Event) => {
        for (const cb of listeners.get(event.type) ?? []) {
          cb(event);
        }
        return true;
      }),
    };
    vi.stubGlobal('window', eventWindow);

    let capturedSignal: AbortSignal | null | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: string | URL | Request, init?: RequestInit) => {
        capturedSignal = init?.signal;
        return new Promise<Response>(() => {});
      })
    );

    const { api: freshApi } = await import('../../lib/api');
    const beforeGen = freshApi.getAuthRequestGeneration();
    void freshApi.guardians.myChildren();

    expect(capturedSignal?.aborted).toBe(false);
    eventWindow.dispatchEvent(new Event('sms-auth-context-changed'));

    expect(freshApi.getAuthRequestGeneration()).toBe(beforeGen + 1);
    expect(capturedSignal?.aborted).toBe(true);
  });
});
