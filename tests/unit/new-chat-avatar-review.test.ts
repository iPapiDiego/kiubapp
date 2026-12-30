import { afterEach, expect, test } from 'bun:test';
import { observeNewChatAvatar } from '../../src/scripts/new-chat-avatar';
const original = globalThis.IntersectionObserver;
afterEach(() => { globalThis.IntersectionObserver = original; });
test('pide una foto solo al entrar la fila visible y cancela la suscripción', () => {
 let fire: (entries: {isIntersecting:boolean}[]) => void = () => {};
 globalThis.IntersectionObserver = class { constructor(callback: typeof fire) { fire = callback; } observe() {} disconnect() {} } as any;
 let subscribed=0, loaded=0, stopped=0;
 const node = { closest: () => null } as unknown as HTMLElement;
 const dispose = observeNewChatAvatar(node, 'fake', true, () => {}, () => { subscribed++; return () => { stopped++; }; }, () => { loaded++; return Promise.resolve(null); });
 expect(loaded).toBe(0); fire([{isIntersecting:false}]); expect(loaded).toBe(0);
 fire([{isIntersecting:true}]); fire([{isIntersecting:true}]); expect(loaded).toBe(1); expect(subscribed).toBe(1);
 dispose(); expect(stopped).toBe(1);
});
