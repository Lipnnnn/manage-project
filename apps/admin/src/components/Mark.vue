<script setup lang="ts">
const glyphs: Record<string, string> = {
  brand: 'M4 13 12 4l8 9-8 7-8-7Z M8 13l4-4 4 4-4 3-4-3Z',
  dashboard: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z M17 11a4 4 0 0 0 0-8 M22 21v-2a4 4 0 0 0-3-4',
  roles: 'M12 22s7-3.5 7-10V5l-7-3-7 3v7c0 6.5 7 10 7 10Z M9 12l2 2 4-4',
  menus: 'M4 5h16v14H4z M9 5v14 M12 9h5 M12 13h5',
  audit: 'M7 3h10l2 2v16H5V5l2-2Z M8 8h8 M8 12h8 M8 16h5',
  files: 'M6 2h7l5 5v15H6Z M13 2v5h5 M9 12h6 M9 16h6',
  posts: 'M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h4',
  arrow: 'M4 12h15 M13 6l6 6-6 6',
  logout: 'M10 4H5v16h5 M9 12h12 M17 8l4 4-4 4',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
};
defineProps<{ name: string; size?: number }>();
</script>

<template>
  <svg :width="size ?? 20" :height="size ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="glyphs[name] ?? glyphs.dashboard" />
  </svg>
</template>