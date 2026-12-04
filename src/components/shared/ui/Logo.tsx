type LogoSize = 'sm' | 'md' | 'lg'

interface LogoProps {
  size?: LogoSize
  withText?: boolean
  title?: string
  subtitle?: string
  onClick?: () => void
  ariaLabel?: string
  /** White mark for placing the logo on an accent-coloured background. */
  inverted?: boolean
}

const Logo = ({
  size = 'md',
  withText = true,
  title = 'Creative Workflow Studio',
  subtitle,
  onClick,
  ariaLabel = 'Open projects',
  inverted = false
}: LogoProps) => {
  const content = (
    <>
      <span className="ui-logo__mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="100%" height="100%">
          <rect className="ui-logo__tile" x="2" y="2" width="20" height="20" rx="5" />
          <path
            className="ui-logo__line"
            pathLength={1}
            d="M7 15.5l3.2-6.5 2.6 4.2 4.2-3"
            fill="none"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>

      {withText && (
        <span className="ui-logo__copy">
          <span className="ui-logo__title">{title}</span>
          {subtitle && <span className="ui-logo__subtitle">{subtitle}</span>}
        </span>
      )}
    </>
  )

  const className = `ui-logo ui-logo--${size}${inverted ? ' ui-logo--inverted' : ''}`

  if (onClick) {
    return (
      <button
        type="button"
        className={`${className} ui-logo--button`}
        onClick={onClick}
        aria-label={ariaLabel}
      >
        {content}
      </button>
    )
  }

  return <div className={className}>{content}</div>
}

export default Logo
