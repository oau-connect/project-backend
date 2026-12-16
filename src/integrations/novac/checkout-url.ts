const MOCK_CHECKOUT_HOST = 'mock.novacpayment.local';

export function isCheckoutUrlCompatible(checkoutUrl: string, mockEnabled: boolean): boolean {
  try {
    const url = new URL(checkoutUrl);
    if (url.protocol !== 'https:') return false;
    return mockEnabled
      ? url.hostname === MOCK_CHECKOUT_HOST
      : url.hostname !== MOCK_CHECKOUT_HOST;
  } catch {
    return false;
  }
}
