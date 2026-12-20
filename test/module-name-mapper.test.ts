import icon from '@/assets/images/icon.png';

describe('Jest module aliases', () => {
  it('resolves assets from the root assets directory', () => {
    expect(icon).toBeTruthy();
  });
});
