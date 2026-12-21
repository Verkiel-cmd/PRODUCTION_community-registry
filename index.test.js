describe('runtime sanity', () => {
  test('fetch is available', () => {
    expect(typeof fetch).toBe('function');
  });

  test('URL parses an https endpoint', () => {
    expect(() => new URL('https://example.com')).not.toThrow();
  });
});