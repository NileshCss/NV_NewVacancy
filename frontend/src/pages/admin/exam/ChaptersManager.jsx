import React, { useState, useEffect } from 'react'
import { fetchExams, fetchSubjects, fetchChapters, createChapter, updateChapter, deleteChapter, reorderChapters } from '../../../services/api'
import { Edit2, Trash2, Plus, Loader2, GripVertical } from 'lucide-react'
import toast from 'react-hot-toast'
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

function SortableItem({ id, chapter, onEdit, onDelete }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id })
  const style = { transform: CSS.Transform.toString(transform), transition }

  return (
    <div ref={setNodeRef} style={style} className="flex items-center gap-4 p-4 bg-[var(--bg-surface)] border-b border-[var(--border)]">
      <div {...attributes} {...listeners} className="cursor-grab text-[var(--text-muted)] hover:text-[var(--text-primary)]">
        <GripVertical size={20} />
      </div>
      <div className="flex-1 font-medium text-[var(--text-primary)] flex items-center gap-2">
        {chapter.name}
      </div>
      <div className="flex items-center gap-3">
        <button onClick={() => onEdit(chapter)} className="text-blue-500 hover:text-blue-600 p-1"><Edit2 size={16} /></button>
        <button onClick={() => onDelete(chapter.id)} className="text-red-500 hover:text-red-600 p-1"><Trash2 size={16} /></button>
      </div>
    </div>
  )
}

export default function ChaptersManager() {
  const [exams, setExams] = useState([])
  const [selectedExamId, setSelectedExamId] = useState('')
  const [subjects, setSubjects] = useState([])
  const [selectedSubjectId, setSelectedSubjectId] = useState('')
  const [chapters, setChapters] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingChapter, setEditingChapter] = useState(null)
  
  const [formData, setFormData] = useState({ name: '', display_order: 0 })
  const [isSubmitting, setIsSubmitting] = useState(false)

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const loadExams = () => {
    setLoading(true)
    setLoadError(null)
    fetchExams().then(raw => {
      const data = Array.isArray(raw) ? raw : []
      setExams(data)
      if (data.length > 0) setSelectedExamId(prev => prev && data.some(e => e.id === prev) ? prev : data[0].id)
      else setLoading(false)
    }).catch((err) => {
      setLoadError(err?.message || 'Failed to load exams.')
      toast.error('Failed to load exams')
      setLoading(false)
    })
  }

  useEffect(() => {
    loadExams()
  }, [])

  useEffect(() => {
    if (!selectedExamId) {
      setSubjects([])
      setSelectedSubjectId('')
      return
    }
    setLoading(true)
    setLoadError(null)
    fetchSubjects(selectedExamId).then(raw => {
      const data = Array.isArray(raw) ? raw : []
      setSubjects(data)
      if (data.length > 0) {
        setSelectedSubjectId(data[0].id)
      } else {
        setSelectedSubjectId('')
        setChapters([])
        setLoading(false)
      }
    }).catch((err) => {
      setLoadError(err?.message || 'Failed to load subjects.')
      toast.error('Failed to load subjects')
      setLoading(false)
    })
  }, [selectedExamId])

  useEffect(() => {
    if (!selectedSubjectId) {
      setChapters([])
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError(null)
    fetchChapters(selectedSubjectId).then(raw => {
      setChapters(Array.isArray(raw) ? raw : [])
    }).catch((err) => {
      setLoadError(err?.message || 'Failed to load chapters.')
      toast.error('Failed to load chapters')
    }).finally(() => setLoading(false))
  }, [selectedSubjectId])

  const handleDragEnd = async (event) => {
    const { active, over } = event
    if (!over || active.id === over.id) return

    const oldIndex = chapters.findIndex(c => c.id === active.id)
    const newIndex = chapters.findIndex(c => c.id === over.id)
    const newItems = arrayMove(chapters, oldIndex, newIndex)
    
    setChapters(newItems)
    
    const payload = newItems.map((item, index) => ({ id: item.id, display_order: index }))
    try {
      await reorderChapters(payload)
      toast.success('Order saved')
    } catch (err) {
      toast.error('Failed to save order')
      fetchChapters(selectedSubjectId).then(setChapters)
    }
  }

  const handleOpenModal = (chap = null) => {
    setEditingChapter(chap)
    if (chap) {
      setFormData({ name: chap.name, display_order: chap.display_order || 0 })
    } else {
      setFormData({ name: '', display_order: chapters.length })
    }
    setIsModalOpen(true)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!formData.name) return toast.error('Name is required')
    setIsSubmitting(true)
    try {
      if (editingChapter) {
        await updateChapter(editingChapter.id, formData)
        toast.success('Chapter updated')
      } else {
        await createChapter({ ...formData, subject_id: selectedSubjectId })
        toast.success('Chapter created')
      }
      const data = await fetchChapters(selectedSubjectId)
      setChapters(data)
      setIsModalOpen(false)
    } catch (err) {
      toast.error(err.message || 'Error saving chapter')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDelete = async (id) => {
    if (!confirm('Are you sure? All topics inside will be deleted.')) return
    try {
      await deleteChapter(id)
      toast.success('Chapter deleted')
      setChapters(await fetchChapters(selectedSubjectId))
    } catch (err) {
      toast.error('Failed to delete chapter')
    }
  }

  if (loading && exams.length === 0) return <div className="p-8 flex justify-center"><Loader2 className="animate-spin text-gray-500" /></div>

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4">
        <div>
          <h2 className="text-xl font-bold text-[var(--text-primary)]">Chapters</h2>
          <p className="text-sm text-[var(--text-muted)]">Manage chapters for a specific subject.</p>
        </div>
        <div className="flex flex-wrap gap-3 items-center">
          <select className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg p-2 text-sm text-[var(--text-primary)]"
                  value={selectedExamId} onChange={e => setSelectedExamId(e.target.value)}>
            <option value="">Select Exam</option>
            {exams.map(ex => <option key={ex.id} value={ex.id}>{ex.name}</option>)}
          </select>
          <select className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg p-2 text-sm text-[var(--text-primary)]"
                  value={selectedSubjectId} onChange={e => setSelectedSubjectId(e.target.value)} disabled={!selectedExamId}>
            <option value="">Select Subject</option>
            {subjects.map(sub => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
          </select>
          <button onClick={() => handleOpenModal()} disabled={!selectedSubjectId} className="btn-primary flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm">
            <Plus size={18} /> Add Chapter
          </button>
        </div>
      </div>

      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 flex flex-col items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
            <Loader2 className="animate-spin text-orange-500" size={22} />
            <span>Loading chapters...</span>
          </div>
        ) : loadError ? (
          <div className="p-8 text-center space-y-3">
            <div className="text-sm text-red-500 font-semibold">Warning {loadError}</div>
            <button type="button" onClick={loadExams} className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold cursor-pointer">
              ↻ Retry
            </button>
          </div>
        ) : !selectedSubjectId ? (
          <div className="p-8 text-center text-[var(--text-muted)]">Please select an exam and a subject first.</div>
        ) : chapters.length === 0 ? (
          <div className="p-8 text-center text-[var(--text-muted)]">No chapters found for this subject.</div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={chapters.map(c => c.id)} strategy={verticalListSortingStrategy}>
              {chapters.map(chap => (
                <SortableItem key={chap.id} id={chap.id} chapter={chap} onEdit={handleOpenModal} onDelete={handleDelete} />
              ))}
            </SortableContext>
          </DndContext>
        )}
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={() => setIsModalOpen(false)}>
          <div className="bg-[var(--bg-card)] rounded-xl w-full max-w-md shadow-2xl border border-[var(--border)]" onClick={e => e.stopPropagation()}>
            <div className="p-5 border-b border-[var(--border)]">
              <h3 className="text-lg font-bold text-[var(--text-primary)]">{editingChapter ? 'Edit Chapter' : 'New Chapter'}</h3>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-[var(--text-secondary)] mb-1">Name</label>
                <input required type="text" className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg p-2 text-[var(--text-primary)]" 
                       value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} />
              </div>
              <div className="flex justify-end gap-3 pt-4 border-t border-[var(--border)]">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 rounded-lg font-medium text-[var(--text-secondary)] bg-[var(--bg-surface)] hover:bg-[var(--border)]">Cancel</button>
                <button type="submit" disabled={isSubmitting} className="px-4 py-2 rounded-lg font-medium text-white bg-blue-600 hover:bg-blue-700 flex justify-center min-w-[80px]">
                  {isSubmitting ? <Loader2 size={18} className="animate-spin" /> : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
