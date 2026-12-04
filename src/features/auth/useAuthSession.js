import { useEffect } from 'react'
import { getSession, onAuthStateChange, signOut } from '../../services/authService'
import { getStoredActiveWorkspaceId } from '../workspaceOnboarding/workspaceAccess'
import { supabase } from '../../lib/supabase'
import { shouldPreserveAuthenticatedRoute } from '../../app/routePaths'

/** Сесія користувача: відновлення під час запуску, реакція на вхід і вихід, гостьовий режим. */
export const useAuthSession = ({
  setLoading, setUser, syncGuestMode, loadWorkspaceContext, resetWorkspaceState, navigateToView,
  isGuestRef, isSigningOutRef, setProjects, userRef, activeWorkspaceRef, location,
  setIsResolvingWorkspaceContext, user, isGuest, loading, view, projects,
  continuePendingWorkspaceAction, loadProjects
}) => {
  // Перевірка автентифікації при завантаженні
  useEffect(() => {
    let mounted = true
    let authStateHandled = false // Прапорець, що вказує чи вже оброблено подію автентифікації
    
    // Таймаут для гарантії, що loading буде встановлено в false
    const timeoutId = setTimeout(() => {
      if (mounted) {
        console.warn('[БД ДЕБАГ] Таймаут перевірки автентифікації - встановлюємо loading в false')
        setLoading(false)
      }
    }, 5000) // 5 секунд максимум (збільшено для дачі часу onAuthStateChange)
    
    const checkAuth = async () => {
      try {
        console.log('[БД ДЕБАГ] Початок перевірки автентифікації...')
        
        // Спочатку перевіряємо, чи є збережена сесія в localStorage (швидка перевірка)
        const storedSession = localStorage.getItem('sb-' + (import.meta.env.VITE_SUPABASE_URL?.split('//')[1]?.split('.')[0] || '') + '-auth-token')
        console.log('[БД ДЕБАГ] Перевірка localStorage на наявність збереженої сесії:', {
          hasStoredSession: !!storedSession,
          storedSessionLength: storedSession?.length || 0
        })
        
        // Якщо є збережена сесія, даємо більше часу на отримання
        const timeoutDuration = storedSession ? 5000 : 3000
        
        const session = await Promise.race([
          getSession(),
          new Promise((resolve) => setTimeout(() => {
            console.warn(`[БД ДЕБАГ] Таймаут getSession (${timeoutDuration}ms) - повертаємо null`)
            resolve(null)
          }, timeoutDuration))
        ])
        console.log('[БД ДЕБАГ] Результат перевірки сесії:', session ? 'Сесію знайдено' : 'Сесію не знайдено')
        
        if (!mounted) return
        
        if (session?.user) {
          console.log('[БД ДЕБАГ] Користувач авторизований:', session.user.email)
          // Перевіряємо, чи вже оброблено подію автентифікації через onAuthStateChange
          if (!authStateHandled) {
            setUser(session.user)
            syncGuestMode(false)

            try {
              await loadWorkspaceContext({
                preferredWorkspaceId: getStoredActiveWorkspaceId(),
                preserveCurrentRoute: true
              })
            } catch (error) {
              console.error('[БД ДЕБАГ] Помилка завантаження workspace context:', error)
            }
        } else {
            console.log('[БД ДЕБАГ] Стан автентифікації вже оброблено через onAuthStateChange, пропускаємо')
          }
        } else {
          console.log('[БД ДЕБАГ] Користувач не авторизований')
          // Перевіряємо, чи вже оброблено подію автентифікації через onAuthStateChange
          if (!authStateHandled) {
            // Явно встановлюємо null для user і false для isGuest
            setUser(null)
            syncGuestMode(false)
            resetWorkspaceState()
            // Встановлюємо view на login якщо користувач не авторизований
            if (mounted) {
              navigateToView('login', { replace: true })
            }
          } else {
            console.log('[БД ДЕБАГ] Стан автентифікації вже оброблено через onAuthStateChange, пропускаємо')
          }
        }
      } catch (error) {
        console.error('[БД ДЕБАГ] Помилка перевірки автентифікації:', error)
        console.error('[БД ДЕБАГ] Детали ошибки:', {
          message: error.message,
          code: error.code,
          details: error.details,
          hint: error.hint
        })
        if (mounted) {
          setUser(null)
          syncGuestMode(false)
          resetWorkspaceState()
        }
      } finally {
        clearTimeout(timeoutId)
        if (mounted) {
          console.log('[БД ДЕБАГ] Перевірка автентифікації завершена, встановлюємо loading в false')
          setLoading(false)
        }
      }
    }

    // Запускаємо перевірку автентифікації
    console.log('[БД ДЕБАГ] Запуск checkAuth...')
    checkAuth()

    // Підписка на зміни статусу автентифікації
    let subscription = null
    try {
      const subscriptionData = onAuthStateChange((event, session) => {
        if (!mounted) return
        
        console.log(`[БД ДЕБАГ] onAuthStateChange: Подія ${event} отримана`, {
          event,
          hasSession: !!session,
          userId: session?.user?.id,
          email: session?.user?.email,
          authStateHandled,
          isGuest: isGuestRef.current
        })
        
        // Обробляємо помилки refresh token
        if (event === 'SIGNED_OUT' && !session && !isSigningOutRef.current) {
          console.log('[БД ДЕБАГ] Виявлено вихід через помилку refresh token')
          authStateHandled = true
          setUser(null)
          syncGuestMode(false)
          resetWorkspaceState()
          setProjects([])
          if (mounted) {
            navigateToView('login', { replace: true })
            setLoading(false)
          }
          return
        }
        
        // Якщо користувач у гостьовому режимі, ігноруємо події автентифікації
        if (isGuestRef.current && event !== 'SIGNED_OUT') {
          console.log('[БД ДЕБАГ] onAuthStateChange: Ігноруємо подію (гостьовий режим)')
          return
        }
        
        // Якщо це подія виходу, яку ми самі викликали, не обробляємо її повторно
        if (event === 'SIGNED_OUT' && isSigningOutRef.current) {
          isSigningOutRef.current = false
          console.log('[БД ДЕБАГ] onAuthStateChange: Ігноруємо подію (самостійний вихід)')
          return
        }
        
        if (session?.user) {
          console.log(`[БД ДЕБАГ] onAuthStateChange: ШВИДКЕ встановлення користувача для події ${event}`)
          const isSameActiveSession =
            userRef.current?.id === session.user.id && Boolean(activeWorkspaceRef.current?.workspaceId)
          const shouldResolveWorkspaceContext =
            (event === 'SIGNED_IN' && !isSameActiveSession) || (event === 'INITIAL_SESSION' && !authStateHandled)

          setUser(session.user)
          syncGuestMode(false)
          if (mounted) {
            if (
              event === 'SIGNED_IN' &&
              shouldResolveWorkspaceContext &&
              !shouldPreserveAuthenticatedRoute(location.pathname)
            ) {
              setIsResolvingWorkspaceContext(true)
              navigateToView('onboarding', { replace: true })
            }
            // Встановлюємо loading в false для подій входу
            if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') {
              console.log(`[БД ДЕБАГ] onAuthStateChange: Встановлюємо loading в false для події ${event}`)
              setLoading(false)
            }
          }
          
          // Встановлюємо прапорець ПІСЛЯ встановлення користувача
          authStateHandled = true
          
          if (!shouldResolveWorkspaceContext) {
            console.log(`[БД ДЕБАГ] onAuthStateChange: Пропускаємо workspace reload для події ${event}`)
            return
          }

          // Тепер виконуємо асинхронні операції (перевірка бану, завантаження проєктів)
          // в фоновому режимі - використовуємо setTimeout щоб не блокувати callback
          setTimeout(async () => {
            try {
              // Перевіряємо бан після встановлення користувача
              console.log(`[БД ДЕБАГ] onAuthStateChange: Перевірка бану для ${session.user.id}`)
            const { data: profile, error: profileError } = await supabase
              .from('profiles')
              .select('banned')
              .eq('id', session.user.id)
              .maybeSingle()
            
            if (profileError) {
                console.warn('[БД ДЕБАГ] Помилка перевірки бану:', profileError.message)
            }
            
              if (!profileError && profile?.banned && mounted) {
                // Якщо користувач забанений, виходимо
                console.log('[БД ДЕБАГ] Користувач забанений, вихід з системи...')
                isSigningOutRef.current = true
                await signOut()
                setUser(null)
                syncGuestMode(false)
                resetWorkspaceState()
                setProjects([])
                if (mounted) {
                  navigateToView('login', { replace: true })
                  setLoading(false)
                }
                alert('Your account has been blocked. Please contact an administrator.')
                return
              }
              
              console.log(`[БД ДЕБАГ] onAuthStateChange: Завантаження workspace context для події ${event}`)
              try {
                await loadWorkspaceContext({
                  preferredWorkspaceId: getStoredActiveWorkspaceId(),
                  preserveCurrentRoute: shouldPreserveAuthenticatedRoute(location.pathname)
                })
              } catch (error) {
                console.error(`[БД ДЕБАГ] onAuthStateChange: Помилка завантаження workspace context для події ${event}:`, error)
              }
              
              console.log(`[БД ДЕБАГ] onAuthStateChange: Обробка події ${event} завершена`, {
                event,
                userId: session.user.id,
                email: session.user.email
              })
            } catch (error) {
              console.error(`[БД ДЕБАГ] onAuthStateChange: Помилка при обробці події ${event}:`, error)
            }
          }, 0)
        } else {
          // Скидаємо стан тільки при явному виході
          if (event === 'SIGNED_OUT') {
            setUser(null)
            syncGuestMode(false)
            resetWorkspaceState()
            setProjects([])
            if (mounted) {
              navigateToView('login', { replace: true })
              setLoading(false) // Убеждаемся, что loading сброшен
            }
          }
          // Для інших подій (наприклад, TOKEN_REFRESHED без користувача) не скидаємо стан
          // щоб не скидати стан гостя
        }
      })
      subscription = subscriptionData?.data?.subscription || subscriptionData?.subscription
    } catch (error) {
      console.error('Error setting up auth state change:', error)
      // Якщо не вдалося підписатися, все одно продовжуємо
      if (mounted) {
        setLoading(false)
      }
    }

    return () => {
      mounted = false
      if (subscription) {
        try {
          subscription.unsubscribe()
        } catch (error) {
          console.error('Error unsubscribing:', error)
        }
      }
    }
  }, [])

  // Періодична перевірка бану для залогінених користувачів
  useEffect(() => {
    if (!user || isGuest || loading) return
    
    let mounted = true // Прапорець для відстеження монтування компонента
    let isCheckingBan = false // Прапорець для запобігання множинних одночасних перевірок

    const checkBanStatus = async () => {
      // Запобігаємо множинним одночасним перевіркам
      if (isCheckingBan) {
        console.log('[БД ДЕБАГ] Перевірка бану вже виконується, пропускаємо...')
        return
      }
      
      try {
        isCheckingBan = true
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('banned')
          .eq('id', user.id)
          .maybeSingle()
        
        if (profileError) {
          console.warn('[БД ДЕБАГ] Помилка періодичної перевірки бану:', profileError.message)
        }
        
        if (!profileError && profile?.banned && mounted) {
          // Якщо користувач забанений, виходимо
          console.log('[БД ДЕБАГ] Пользователь забанен, выход из системы...')
          await signOut()
          if (mounted) {
            setUser(null)
            syncGuestMode(false)
            resetWorkspaceState()
            setProjects([])
            navigateToView('login', { replace: true })
            setLoading(false) // Убеждаемся, что loading сброшен
            alert('Ваш аккаунт заблокирован. Обратитесь к администратору.')
          }
        }
      } catch (error) {
        console.error('[БД ДЕБАГ] Помилка періодичної перевірки бану:', error)
      } finally {
        isCheckingBan = false
      }
    }

    // Перевіряємо бан кожні 30 секунд
    const intervalId = setInterval(() => {
      if (mounted && user && !isGuest && !loading && !isCheckingBan) {
        checkBanStatus()
      }
    }, 30000)
    
    // Перевіряємо одразу при монтуванні (тільки якщо не в процесі завантаження)
    // Використовуємо невелику затримку, щоб переконатися, що loading завершено
    const timeoutId = setTimeout(() => {
      if (mounted && !loading && user && !isGuest && !isCheckingBan) {
        checkBanStatus()
      }
    }, 500)

    return () => {
      mounted = false
      if (intervalId) {
        clearInterval(intervalId)
      }
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
    }
  }, [user, isGuest, loading])

  // Синхронізуємо view зі станом автентифікації
  // Прибрано для запобігання зациклюванню - onAuthStateChange вже керує view
  // Цей useEffect викликав конфлікти з onAuthStateChange

  const handleAuthSuccess = async (options = {}) => {
    const shouldContinuePendingWorkspaceAction = options.continuePendingWorkspaceAction !== false
    const startTime = performance.now()
    const time = new Date().toLocaleTimeString('uk-UA', { hour12: false, fractionalSecondDigits: 3 })
    console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Початок обробки успішного входу...`)
    console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Поточний стан:`, {
      view,
      hasUser: !!user,
      isGuest,
      loading,
      projectsCount: projects.length
    })
    
    try {
      // Крок 1: Отримання сесії
      console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Крок 1 - Отримання сесії`)
      const sessionStartTime = performance.now()
      const session = await getSession()
      const sessionDuration = (performance.now() - sessionStartTime).toFixed(2)
      
      if (!session?.user) {
        const totalDuration = (performance.now() - startTime).toFixed(2)
        console.warn(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Сесію не знайдено після входу (${sessionDuration}ms, загалом ${totalDuration}ms)`)
        setLoading(false)
        return null
      }
      
      console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Крок 1 успішний (${sessionDuration}ms)`, {
        userId: session.user.id,
        email: session.user.email
      })
      
      // Крок 2: Перевірка бану
      console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Крок 2 - Перевірка бану`)
      const banCheckStartTime = performance.now()
      try {
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('banned')
          .eq('id', session.user.id)
          .maybeSingle()
        
        const banCheckDuration = (performance.now() - banCheckStartTime).toFixed(2)
        
        if (profileError) {
          console.warn(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Помилка перевірки бану (${banCheckDuration}ms)`, {
            message: profileError.message,
            code: profileError.code
          })
        }
        
        if (!profileError && profile?.banned) {
          const totalDuration = (performance.now() - startTime).toFixed(2)
          console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Користувач забанений, вихід... (загалом ${totalDuration}ms)`)
          await signOut()
          setUser(null)
          syncGuestMode(false)
          resetWorkspaceState()
          setProjects([])
          navigateToView('login', { replace: true })
          setLoading(false)
          alert('Ваш акаунт заблоковано. Зверніться до адміністратора.')
          return null
        }
        
        console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Крок 2 успішний (${banCheckDuration}ms)`, {
          banned: profile?.banned || false
        })
      } catch (banCheckError) {
        const banCheckDuration = (performance.now() - banCheckStartTime).toFixed(2)
        console.warn(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Помилка перевірки статусу бану (${banCheckDuration}ms)`, banCheckError)
        // Продовжуємо навіть якщо не вдалося перевірити бан
      }
      
      // Крок 3: Встановлення користувача
      console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Крок 3 - Встановлення користувача`)
      setUser(session.user)
      syncGuestMode(false)
      console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Крок 3 завершено - стан оновлено`, {
        userId: session.user.id,
        email: session.user.email
      })
      
      // Крок 4: Завантаження workspace context
      console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Крок 4 - Завантаження workspace context`)
      const loadProjectsStartTime = performance.now()
      try {
        await loadWorkspaceContext({
          preferredWorkspaceId: getStoredActiveWorkspaceId()
        })
        const loadProjectsDuration = (performance.now() - loadProjectsStartTime).toFixed(2)
        console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Крок 4 успішний (${loadProjectsDuration}ms)`)
      } catch (error) {
        const loadProjectsDuration = (performance.now() - loadProjectsStartTime).toFixed(2)
        console.error(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Помилка завантаження workspace context (${loadProjectsDuration}ms)`, {
          message: error.message,
          code: error.code
        })
        // Продовжуємо навіть якщо не вдалося завантажити workspace context
      }
      
      // Крок 5: Встановлення loading
      console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Крок 5 - Встановлення loading`)
      setLoading(false)

      if (shouldContinuePendingWorkspaceAction) {
        await continuePendingWorkspaceAction(session.user)
      }
      
      const totalDuration = (performance.now() - startTime).toFixed(2)
      console.log(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Вхід завершено успішно (загалом ${totalDuration}ms)`, {
        loading: false,
        hasUser: true,
        isGuest: false
      })
      return session.user
    } catch (error) {
      const totalDuration = (performance.now() - startTime).toFixed(2)
      console.error(`[${time}] [БД ДЕБАГ] handleAuthSuccess: Помилка при обробці входу (${totalDuration}ms)`, {
        message: error.message,
        code: error.code,
        stack: error.stack
      })
      setLoading(false)
      // Не встановлюємо помилку тут, щоб не заважати onAuthStateChange
      return null
    }
  }

  const handleGuestLogin = async () => {
    const time = new Date().toLocaleTimeString('uk-UA', { hour12: false, fractionalSecondDigits: 3 })
    console.log(`[${time}] [БД ДЕБАГ] handleGuestLogin: Початок`)
    
    try {
      // Встановлюємо гостьовий режим
      // Для гостя user має бути null, а isGuest = true
      console.log(`[${time}] [БД ДЕБАГ] handleGuestLogin: Встановлення гостьового режиму`)
      setUser(null)
      syncGuestMode(true)
      resetWorkspaceState()
      setLoading(false) // Скидаємо loading для гостя
      navigateToView('projects', { replace: true }) // Встановлюємо view одразу
      
      console.log(`[${time}] [БД ДЕБАГ] handleGuestLogin: Завантаження проєктів для гостя`)
      // Завантажуємо проєкти для гостя
    await loadProjects()
      
      console.log(`[${time}] [БД ДЕБАГ] handleGuestLogin: Завершено успішно`)
    } catch (error) {
      const time = new Date().toLocaleTimeString('uk-UA', { hour12: false, fractionalSecondDigits: 3 })
      console.error(`[${time}] [БД ДЕБАГ] handleGuestLogin: Помилка`, error)
      setLoading(false)
      navigateToView('login', { replace: true })
    }
  }

  return {
    handleAuthSuccess, handleGuestLogin
  }
}
