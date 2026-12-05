import { useColorScheme } from 'react-native';

const light = {
  bg: '#F6F5F2', card: '#FFFFFF', text: '#16151A', muted: '#6B6A72', border: '#E4E2DD',
  accent: '#E8453C', accentText: '#FFFFFF', good: '#1F8A5B', warn: '#B7791F', bad: '#9AA0A6', chip: '#EFEDE8',
};
const dark = {
  bg: '#0F0F12', card: '#1A1A20', text: '#F3F2F0', muted: '#9B9AA3', border: '#2A2A32',
  accent: '#FF5A4F', accentText: '#FFFFFF', good: '#3CC48A', warn: '#E0A94A', bad: '#6B6F75', chip: '#24242C',
};

export function useTheme() {
  return useColorScheme() === 'dark' ? dark : light;
}
