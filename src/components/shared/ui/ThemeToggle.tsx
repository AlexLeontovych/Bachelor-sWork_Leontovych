import { Moon, Sun } from 'lucide-react'
import { toggleTheme, useTheme } from '../../../lib/theme'

interface ThemeToggleProps {
  className?: string
}

const ThemeToggle = ({ className = '' }: ThemeToggleProps) => {
  const theme = useTheme()
  const isDark = theme === 'dark'

  return (
    <button
      type="button"
      className={`ui-theme-toggle ${className}`.trim()}
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      title={isDark ? 'Light theme' : 'Dark theme'}
    >
      <span className="ui-theme-toggle__icon" key={theme}>
        {isDark ? <Sun size={16} /> : <Moon size={16} />}
      </span>
    </button>
  )
}

export default ThemeToggle
