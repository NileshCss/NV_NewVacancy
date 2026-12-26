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
    document.title = 'Class of 2027 · NewVacancy US'
    return () => { document.title = previous }
  }, [])

  function enter(page) {
    sessionStorage.setItem('redirectAfterLogin', 'us-2027')
    navigate(page)
  }

  return <Experience key={user?.id || 'guest'} api={api} email={user?.email} name={displayName}
    enter={enter} signOut={signOut} home={() => navigate('home')} />
}
