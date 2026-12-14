const GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];
function normalizeSettings(value) {
  return {
    name: typeof value?.name === 'string' && value.name.trim() ? value.name.trim() : 'NOTAB',
    color: GROUP_COLORS.includes(value?.color) ? value.color : 'grey'
  };
}
