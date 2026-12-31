import { useEffect, useMemo } from 'react'
import { useRouter } from '../context/RouterContext'
import { useAuth } from '../context/AuthContext'
import { careerApi } from './gateway'
import { Experience } from './Experience'

export default function CareerPage() {
  const { user, profile, signOut } = useAuth()
  const displayName = (profile?.id === user?.id && profile?.full_name) || user?.user_metadata?.full_name || ''
  const { navigate } = useRouter()
  const id = user?.id
  const api = useMemo(() => id ? careerApi(id) : null, [id])
  useEffect(() => {
    const previous = document.title
    document.title = 'Class of 2027 US Student Workspace · NewVacancy'
    return () => {
      if (document.querySelector('link[rel="canonical"][href$="/us-2027"]')) {
        document.querySelectorAll('link[rel="canonical"][href$="/us-2027"], meta[property="og:url"][content$="/us-2027"], meta[property="og:type"], meta[property="og:title"], meta[property="og:description"], meta[name="description"]').forEach(tag => tag.remove())
        document.title = "New_vacancy | NV — India's Job Portal"
      } else document.title = previous
    }
  }, [])

  function enter(page) {
    sessionStorage.setItem('redirectAfterLogin', 'us-2027')
    navigate(page)
  }

  return <Experience key={user?.id || 'guest'} api={api} email={user?.email} name={displayName}
    enter={enter} signOut={signOut} home={() => navigate('home')} />
}
