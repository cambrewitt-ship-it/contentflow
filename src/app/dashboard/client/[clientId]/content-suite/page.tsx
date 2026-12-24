'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import { use } from 'react'
import { useInputGlide } from '@/hooks/useInputGlide'
import { GeneratePromptBox, ChatRefineInput } from '@/components/CaptionPrompt'
import { useSearchParams, useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog'
import { Loader2, Plus, Edit3, Wand2, X, ChevronDown, Lightbulb, Clock, RefreshCw, AlertCircle, CheckCircle, Check, Image as ImageIcon, Video as VideoIcon, Brain, Settings, Images, Upload, FileText, Bot } from 'lucide-react'
import PhotoSwapDialog from '@/components/PhotoSwapDialog'
import { isVideoUrl } from '@/lib/videoUtils'
import Link from 'next/link'
import { SocialPreviewColumn } from './SocialPreviewColumn'
import { ContentIdeasColumn } from './ContentIdeasColumn'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ContentStoreProvider, ContentFocus, CopyTone } from '@/lib/contentStore'
import { useAuth } from '@/contexts/AuthContext'
import { SchedulePostModal, Platform } from '@/components/SchedulePostModal'
import { ChatCaptionOption } from '@/components/ChatCaptionOption'
import { SuggestedRuleChip } from '@/components/SuggestedRuleChip'
import CaptionPlaybook from '@/components/CaptionPlaybook'
import { ThinkingIndicator } from '@/components/ThinkingIndicator'
import ContentAgentPanel from '@/components/ContentAgentPanel'
import { publishedCaption } from '@/lib/candidateCaption'
import type { AutopilotCandidate } from '@/types/autopilot'
import { LazyImageEditor as ImageEditor } from '@/components/image-editor'
import { CaptionToolsPanel } from '@/components/caption-tools/CaptionToolsPanel'

interface Project {
  id: string
  name: string
  description: string
  status: string
  created_at: string
  content_metadata?: {
    posts?: Array<{
      id: string;
      images?: Array<{
        id: string;
        notes?: string;
        preview: string;
      }>;
      captions?: Array<{
        id: string;
        text: string;
        isSelected: boolean;
      }>;
      selectedCaption?: string;
      postNotes?: string;
      activeImageId?: string;
      createdAt?: string;
    }>;
  };
}

interface Client {
  id: string
  name: string
  logo_url?: string
  caption_dos?: string | null
  caption_donts?: string | null
  brand_voice_examples?: string | null
  brand_tov?: string | null
}

interface PageProps {
  params: Promise<{ clientId: string }>
}

import { useContentStore } from '@/lib/contentStore'
import { CaptionTextarea } from '@/components/caption-library/CaptionTextarea'
import { InstagramVideoSizeNotice, MediaPreparingBanner } from '@/components/InstagramVideoNotices'
import { postToSchedule } from '@/lib/schedulePostClient'

export default function ContentSuitePage({ params }: PageProps) {
  const { clientId } = use(params)
  const searchParams = useSearchParams()
  const router = useRouter()
  const { getAccessToken } = useAuth()
  
  // Editing state
  const [isEditing, setIsEditing] = useState(false)
  const [editingPostId, setEditingPostId] = useState<string | null>(null)
  const [editingPost, setEditingPost] = useState<any>(null)
  const [loadingPost, setLoadingPost] = useState(false)
  const [updatingPost, setUpdatingPost] = useState(false)
  
  // Existing state
  const [isSendingToScheduler, setIsSendingToScheduler] = useState(false)
  const [projects, setProjects] = useState<Project[]>([])
  const [projectsLoading, setProjectsLoading] = useState(false)
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null) // For tagging posts with project
  const [addingToProject, setAddingToProject] = useState<string | null>(null)
  const [showNewProjectForm, setShowNewProjectForm] = useState(false)
  const [newProjectName, setNewProjectName] = useState("")
  const [newProjectDescription, setNewProjectDescription] = useState("")
  const [creatingProject, setCreatingProject] = useState(false)
  const [preloadedContent, setPreloadedContent] = useState<{
    image: string;
    notes: string;
    fileName: string;
    uploadId: string | null;
    scheduledDate?: string;
    scheduledTime?: string;
  } | null>(null)
  
  // Message state for success/error notifications
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  
  // Schedule modal state
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false)

  // Connected accounts for scheduling
  const [connectedAccounts, setConnectedAccounts] = useState<any[]>([])
  
  // Client state
  const [client, setClient] = useState<Client | null>(null)
  const [clientLoading, setClientLoading] = useState(true)
  const [clientRetryCount, setClientRetryCount] = useState(0)

  // Fetch client data
  const fetchClient = useCallback(async () => {
    if (!clientId) return
    
    try {
      setClientLoading(true)
      const accessToken = getAccessToken()
      
      if (!accessToken) {
        if (clientRetryCount < 5) { // Maximum 5 retries
          console.log(`⏳ Access token not ready yet, retry ${clientRetryCount + 1}/5...`)
          setClientRetryCount(prev => prev + 1)
          setTimeout(() => {
            fetchClient()
          }, 1000) // Retry after 1 second
          return
        } else {
          console.warn('⚠️ Max retries reached for access token, proceeding without client data')
          setClient(null)
          setClientLoading(false)
          return
        }
      }

      // Reset retry count on successful access token retrieval
      setClientRetryCount(0)

      const response = await fetch(`/api/clients/${clientId}`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`
        }
      })

      if (!response.ok) {
        throw new Error(`Failed to fetch client: ${response.statusText}`)
      }

      const data = await response.json()
      setClient(data.client)
      console.log('✅ Client data fetched:', data.client)
      console.log('🔍 Client logo URL:', data.client?.logo_url)
      
    } catch (error) {
      console.error('❌ Error fetching client:', error)
      // Set client to null on error so the component can still render
      setClient(null)
    } finally {
      setClientLoading(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, clientRetryCount, getAccessToken])

  // Fetch post data for editing
  const fetchPostForEditing = useCallback(async (postId: string) => {
    if (!clientId) return
    
    try {
      setLoadingPost(true)
      console.log('🔍 Fetching post for editing:', postId)
      
      const response = await fetch(`/api/posts-by-id/${postId}?client_id=${clientId}`)
      
      if (!response.ok) {
        if (response.status === 404) {
          throw new Error('Post not found')
        }
        throw new Error(`Failed to fetch post: ${response.status}`)
      }
      
      const data = await response.json()
      if (data.post) {
        setEditingPost(data.post)
        console.log('✅ Post fetched for editing:', data.post)
      } else {
        throw new Error('No post data received')
      }
    } catch (error) {
      console.error('❌ Error fetching post for editing:', error)
      alert(`Failed to load post for editing: ${error instanceof Error ? error.message : String(error)}`)
      // Redirect back to calendar on error
      router.push(`/dashboard/client/${clientId}/calendar`)
    } finally {
      setLoadingPost(false)
    }
  }, [clientId, router])

  // Fetch projects for the client
  useEffect(() => {
    async function fetchProjects() {
      if (!clientId) return
      
      try {
        setProjectsLoading(true)
        const accessToken = getAccessToken()
        
        const response = await fetch(`/api/projects?clientId=${clientId}`, {
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          }
        })
        
        if (!response.ok) {
          throw new Error(`Failed to fetch projects: ${response.status}`)
        }
        
        const data = await response.json()
        if (data.success) {
          setProjects(data.projects)
        } else {
          throw new Error(data.error || 'Failed to load projects')
        }
      } catch (error) {
        console.error('Error fetching projects:', error)
        // Could add error state here if needed
      } finally {
        setProjectsLoading(false)
      }
    }

    if (clientId) {
      fetchProjects()
    }
  }, [clientId])

  // Fetch connected accounts for scheduling
  useEffect(() => {
    async function fetchConnectedAccounts() {
      if (!clientId) return
      
      try {
        const accessToken = getAccessToken()
        
        const response = await fetch(`/api/late/get-accounts/${clientId}`, {
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          }
        })
        
        if (!response.ok) {
          throw new Error(`Failed to fetch accounts: ${response.status}`)
        }
        
        const data = await response.json()
        setConnectedAccounts(data.accounts || [])
      } catch (error) {
        console.error('Error fetching connected accounts:', error)
      }
    }

    if (clientId) {
      fetchConnectedAccounts()
    }
  }, [clientId, getAccessToken])

  // Fetch client data when clientId changes
  useEffect(() => {
    setClientRetryCount(0) // Reset retry count when clientId changes
    fetchClient()
  }, [clientId, fetchClient])

  // Check for editPostId URL parameter
  useEffect(() => {
    const editPostId = searchParams?.get('editPostId')
    if (editPostId) {
      setEditingPostId(editPostId)
      setIsEditing(true)
      fetchPostForEditing(editPostId)
    }
  }, [searchParams, clientId, fetchPostForEditing])

  // Check for content inbox pre-load parameters
  useEffect(() => {
    const uploadId = searchParams?.get('uploadId')
    const scheduledDate = searchParams?.get('scheduledDate')
    
    // Check if scheduledDate is provided (from calendar + button)
    if (scheduledDate && !uploadId) {
      console.log('🔄 Pre-loading scheduled date from URL params:', scheduledDate)
      setPreloadedContent({
        image: '',
        notes: '',
        fileName: '',
        uploadId: null,
        scheduledDate: scheduledDate,
        scheduledTime: undefined
      })
      return
    }
    
    if (uploadId) {
      // Try to get preloaded content from sessionStorage first
      const storedContent = sessionStorage.getItem('preloadedContent')
      if (storedContent) {
        try {
          const imageData = JSON.parse(storedContent)
          console.log('🔄 Pre-loading content from sessionStorage:', imageData)
          setPreloadedContent({
            image: imageData.image,
            notes: imageData.notes || '',
            fileName: imageData.fileName,
            uploadId: imageData.uploadId || uploadId,
            scheduledDate: imageData.scheduledDate || scheduledDate,
            scheduledTime: imageData.scheduledTime
          })
          // Clear the sessionStorage after use
          sessionStorage.removeItem('preloadedContent')
          return
        } catch (error) {
          console.error('Error parsing stored content:', error)
        }
      }
      
      // Fallback to URL parameters (for backward compatibility)
      const image = searchParams?.get('image')
      const notes = searchParams?.get('notes')
      const fileName = searchParams?.get('fileName')
      
      if (image && fileName) {
        console.log('🔄 Pre-loading content from URL params:', { image, notes, fileName, uploadId })
        setPreloadedContent({
          image,
          notes: notes || '',
          fileName,
          uploadId: uploadId || null,
          scheduledDate: scheduledDate || undefined,
          scheduledTime: undefined
        })
      }
    }
  }, [searchParams])

  // Create new project
  const handleCreateProject = async () => {
    if (!newProjectName.trim()) return;
    
    try {
      setCreatingProject(true)
      const accessToken = getAccessToken()
      
      const response = await fetch('/api/projects', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          client_id: clientId,
          name: newProjectName.trim(),
          description: newProjectDescription.trim()
        })
      })
      
      if (!response.ok) {
        throw new Error(`Failed to create project: ${response.statusText}`)
      }
      
      const data = await response.json()
      if (data.success) {
        setProjects(prev => [data.project, ...prev])
        setSelectedProjectId(data.project.id) // Auto-select the newly created project
        setNewProjectName("")
        setNewProjectDescription("")
        setShowNewProjectForm(false)
        console.log('✅ Project created successfully:', data.project)
      } else {
        throw new Error(data.error || 'Failed to create project')
      }
    } catch (err) {
      console.error('❌ Error creating project:', err)
      alert(`Failed to create project: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setCreatingProject(false)
    }
  }

  // Handle updating an existing post
  const handleUpdatePost = async (
    selectedCaption: string,
    uploadedImages: { preview: string; id: string; file?: File; blobUrl?: string }[]
  ) => {
    if (!editingPostId || !clientId) return
    
    try {
      setUpdatingPost(true)
      console.log('🔄 Updating post:', editingPostId)
      
      // Get the actual caption from content store if selectedCaption is empty
      const finalCaption = selectedCaption?.trim() || editingPost?.caption || ''
      
      if (!finalCaption.trim()) {
        throw new Error('Caption is required to update the post')
      }
      
      console.log('📝 Final caption for update:', finalCaption)
      
      // Handle image conversion from base64 to blob URL if needed
      let imageUrl = uploadedImages[0]?.preview || editingPost?.image_url
      
      console.log('🔍 Image URL type check:', {
        hasImage: !!imageUrl,
        isBase64: imageUrl?.startsWith('data:image/'),
        isBlob: imageUrl?.startsWith('blob:'),
        isHttps: imageUrl?.startsWith('https://'),
        length: imageUrl?.length,
        preview: imageUrl?.substring(0, 100) + '...'
      })
      
      if (imageUrl && imageUrl.startsWith('data:image/')) {
        console.log('🔄 Converting base64 image to blob URL...')
        try {
          // Extract MIME type from base64 string
          const mimeType = imageUrl.match(/data:([^;]+)/)?.[1] || 'image/jpeg'
          console.log('📝 Detected MIME type:', mimeType)
          
          // Upload to Vercel Blob via API
          const filename = `post-${editingPostId}-${Date.now()}.${mimeType.split('/')[1] || 'jpg'}`
          console.log('📤 Uploading to blob with filename:', filename)
          
          const accessToken = getAccessToken()
          
          const uploadResponse = await fetch('/api/upload-image', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${accessToken}`,
            },
            body: JSON.stringify({
              imageData: imageUrl,
              filename: filename
            })
          })
          
          if (uploadResponse.ok) {
            const uploadResult = await uploadResponse.json()
            imageUrl = uploadResult.url
            console.log('✅ Image converted to blob URL:', imageUrl)
          } else {
            const errorData = await uploadResponse.json()
            console.error('❌ Upload failed:', errorData)
            throw new Error(errorData.error || 'Upload failed')
          }
        } catch (error) {
          console.error('❌ Error converting image:', error)
          console.warn('⚠️ Using original image URL')
        }
      } else {
        console.log('ℹ️ Image is not base64, using as-is:', imageUrl?.substring(0, 100))
      }
      
      const allMediaUrls = uploadedImages
        .map((img) => img.blobUrl || img.preview)
        .filter((url): url is string => !!url && url.startsWith('https://'))

      // Prepare the update data
      const updateData = {
        client_id: clientId,
        edited_by_user_id: clientId, // Using clientId as user ID for now
        caption: finalCaption,
        image_url: imageUrl,
        media_urls: allMediaUrls.length > 1 ? allMediaUrls : null,
        platforms: ['instagram', 'facebook', 'twitter'], // Default platforms
        edit_reason: 'Updated via content suite',
        // Only include media_type for main posts table, not calendar tables
        ...(editingPost?.scheduled_date ? {} : { media_type: 'image' }),
        // Include AI settings if available
        ai_settings: editingPost?.ai_settings || {},
        // Include tags and categories if available
        tags: editingPost?.tags || [],
        categories: editingPost?.categories || []
      }
      
      const response = await fetch(`/api/posts-by-id/${editingPostId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(updateData)
      })
      
      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || `Failed to update post: ${response.status}`)
      }
      
      const data = await response.json()
      console.log('✅ Post updated successfully:', data)
      
      // Redirect back to calendar with success message and refresh flag
      router.push(`/dashboard/client/${clientId}/calendar?projectId=${editingPost?.project_id}&success=Post updated successfully&refresh=true`)
      
    } catch (error) {
      console.error('❌ Error updating post:', error)
      alert(`Failed to update post: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setUpdatingPost(false)
    }
  }

  // Handle canceling edit
  const handleCancelEdit = () => {
    if (editingPost?.project_id) {
      router.push(`/dashboard/client/${clientId}/calendar?projectId=${editingPost.project_id}`)
    } else {
      router.push(`/dashboard/client/${clientId}/calendar`)
    }
  }

  const handleSendToScheduler = async (
    selectedCaption: string,
    uploadedImages: { preview: string; id: string; file?: File; blobUrl?: string }[]
  ): Promise<boolean> => {
    // If editing, update the post instead of sending to scheduler
    if (isEditing) {
      await handleUpdatePost(selectedCaption, uploadedImages)
      return false
    }
    
    console.log('Adding to calendar - caption length:', selectedCaption?.length || 0, 'images count:', uploadedImages.length, 'project_id:', selectedProjectId)
    
    // Validate we have required content
    if (!selectedCaption || selectedCaption.trim() === '') {
      alert('Please provide a caption for your post')
      return false
    }
    
    // No images is fine — that's a text-only post (e.g. copy + an article link)
    setIsSendingToScheduler(true)
    
    try {
      // Every uploaded photo goes into the post, in thumbnail order (first photo = cover)
      const mediaUrls = uploadedImages.map((image) => {
        // Prefer blobUrl (cloud storage) over preview
        const url = image.blobUrl || image.preview

        if ((image as any).uploadFailed) {
          throw new Error('A photo failed to upload. Please remove it and try uploading again.')
        }

        if (!url) {
          throw new Error('No image URL available. Please wait for your photos to finish uploading.')
        }

        if (!url.startsWith('https://')) {
          if (url.startsWith('data:')) {
            const base64Size = Math.round((url.length * 3) / 4 / (1024 * 1024))
            throw new Error(`A photo is still processing (${base64Size}MB). Please wait a moment and try again.`)
          }
          if (url.startsWith('blob:')) {
            throw new Error('Photos are still uploading to cloud storage. Please wait and try again.')
          }
          throw new Error('Invalid image format. Please re-upload the photo.')
        }

        return url
      })
      const imageUrl: string | null = mediaUrls[0] ?? null
      const carouselUrls = mediaUrls.length > 1 ? mediaUrls : null

      console.log('✅ Using media URLs:', mediaUrls.length)
      
      // Check if this upload came from a specific date in the calendar
      const hasScheduledDate = preloadedContent?.scheduledDate
      
      if (hasScheduledDate) {
        // Add to scheduled posts on the specified date
        // If no time is provided, use a default time of 12:00 PM
        const scheduledTime = preloadedContent?.scheduledTime || '12:00 PM'
        
        console.log('Adding to scheduled posts on date:', preloadedContent?.scheduledDate, 'at time:', scheduledTime)
        
        const scheduledPostData = {
          client_id: clientId,
          project_id: selectedProjectId,
          caption: selectedCaption,
          image_url: imageUrl,
          media_urls: carouselUrls,
          scheduled_date: preloadedContent?.scheduledDate,
          scheduled_time: scheduledTime,
          post_notes: '',
        }
        
        console.log('Sending scheduled post to calendar API:', { 
          ...scheduledPostData, 
          image_url: imageUrl ? imageUrl.substring(0, 50) + '...' : null
        })
        
        // Add to calendar_scheduled_posts via API
        const accessToken = getAccessToken()
        
        const response = await fetch('/api/calendar/scheduled', {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${accessToken}`
          },
          body: JSON.stringify({
            scheduledPost: scheduledPostData
          })
        })
        
        if (!response.ok) {
          const errorData = await response.json()
          throw new Error(errorData.error || `Failed to add scheduled post: ${response.status}`)
        }
        
        const result = await response.json()
        console.log('✅ Post added to scheduled calendar:', result)
      } else {
        // Add to unscheduled posts (default behavior)
        console.log('Adding to unscheduled posts')
        
        const postData = {
          client_id: clientId,
          project_id: selectedProjectId,
          caption: selectedCaption,
          image_url: imageUrl,
          media_urls: carouselUrls,
          post_notes: '',
        }
        
        console.log('Sending post to calendar API:', { 
          ...postData, 
          image_url: imageUrl ? imageUrl.substring(0, 50) + '...' : null
        })
        
        // Add to calendar_unscheduled_posts via API
        const accessToken = getAccessToken()
        
        const response = await fetch('/api/calendar/unscheduled', {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${accessToken}`
          },
          body: JSON.stringify(postData)
        })
        
        if (!response.ok) {
          const errorData = await response.json()
          throw new Error(errorData.error || `Failed to add to calendar: ${response.status}`)
        }
        
        const result = await response.json()
        console.log('✅ Post added to unscheduled calendar:', result)
      }
      
      // If this was created from a client upload, delete the upload
      if (preloadedContent?.uploadId) {
        try {
          console.log('🗑️ Deleting processed client upload:', preloadedContent.uploadId)
          const deleteResponse = await fetch(`/api/clients/${clientId}/uploads/${preloadedContent.uploadId}`, {
            method: 'DELETE'
          })
          
          if (deleteResponse.ok) {
            console.log('✅ Client upload deleted successfully')
          } else {
            console.error('⚠️ Failed to delete client upload, but post was added to calendar')
          }
        } catch (error) {
          console.error('⚠️ Error deleting client upload:', error)
          // Don't fail the whole operation if delete fails
        }
      }
      
      // Show success message and stay on page instead of navigating
      setMessage({ type: 'success', text: 'Successfully added to calendar!' })
      
      // Auto-hide success message after 5 seconds
      setTimeout(() => {
        setMessage(null)
      }, 5000)
      
      // Optional: Clear the form or reset state here if desired
      // This allows users to add multiple posts without navigation
      return true
    } catch (error) {
      console.error('❌ Error adding to calendar:', error)
      setMessage({ 
        type: 'error', 
        text: `Failed to add post to calendar: ${error instanceof Error ? error.message : 'Unknown error'}` 
      })
      
      // Auto-hide error message after 7 seconds
      setTimeout(() => {
        setMessage(null)
      }, 7000)
      return false
    } finally {
      setIsSendingToScheduler(false)
    }
  }

  // Convert connected accounts to Platform[] format for modal
  const availablePlatforms: Platform[] = connectedAccounts.map(acc => {
    // Extract just the platform name (remove "Account" suffix if present)
    let platformName = acc.name || ''
    if (platformName.toLowerCase().endsWith(' account')) {
      platformName = platformName.slice(0, -8) // Remove " Account" suffix
    }
    // If no name or still empty, use platform type capitalized
    if (!platformName) {
      platformName = acc.platform.charAt(0).toUpperCase() + acc.platform.slice(1)
    }
    return {
      id: acc._id,
      name: platformName,
      type: acc.platform as Platform['type']
    }
  })

  return (
    <ContentStoreProvider clientId={clientId}>
      <ContentSuiteContent 
        clientId={clientId}
        client={client}
        setClient={setClient}
        projects={projects}
        projectsLoading={projectsLoading}
        setProjects={setProjects}
        selectedProjectId={selectedProjectId}
        setSelectedProjectId={setSelectedProjectId}
        handleSendToScheduler={handleSendToScheduler}
        isSendingToScheduler={isSendingToScheduler}
        addingToProject={addingToProject}
        setAddingToProject={setAddingToProject}
        showNewProjectForm={showNewProjectForm}
        setShowNewProjectForm={setShowNewProjectForm}
        newProjectName={newProjectName}
        setNewProjectName={setNewProjectName}
        newProjectDescription={newProjectDescription}
        setNewProjectDescription={setNewProjectDescription}
        creatingProject={creatingProject}
        handleCreateProject={handleCreateProject}
        // Editing props
        isEditing={isEditing}
        editingPost={editingPost}
        loadingPost={loadingPost}
        updatingPost={updatingPost}
        handleCancelEdit={handleCancelEdit}
        // Preloaded content props
        preloadedContent={preloadedContent}
        // Message state
        message={message}
        // Schedule modal props
        isScheduleModalOpen={isScheduleModalOpen}
        setIsScheduleModalOpen={setIsScheduleModalOpen}
        availablePlatforms={availablePlatforms}
        connectedAccounts={connectedAccounts}
      />
    </ContentStoreProvider>
  )
}

// Props interface for ContentSuiteContent
interface ContentSuiteContentProps {
  clientId: string
  client: Client | null
  setClient: React.Dispatch<React.SetStateAction<Client | null>>
  projects: Project[]
  projectsLoading: boolean
  setProjects: (projects: Project[]) => void
  selectedProjectId: string | null
  setSelectedProjectId: (projectId: string | null) => void
  handleSendToScheduler: (selectedCaption: string, uploadedImages: { preview: string; id: string; file?: File; blobUrl?: string }[]) => Promise<boolean>
  isSendingToScheduler: boolean
  addingToProject: string | null
  setAddingToProject: (projectId: string | null) => void
  showNewProjectForm: boolean
  setShowNewProjectForm: (show: boolean) => void
  newProjectName: string
  setNewProjectName: (name: string) => void
  newProjectDescription: string
  setNewProjectDescription: (description: string) => void
  creatingProject: boolean
  handleCreateProject: () => Promise<void>
  isEditing: boolean
  editingPost: any
  loadingPost: boolean
  updatingPost: boolean
  handleCancelEdit: () => void
  preloadedContent: {
    image: string;
    notes: string;
    fileName: string;
    uploadId: string | null;
    scheduledDate?: string;
    scheduledTime?: string;
  } | null
  message: { type: 'success' | 'error'; text: string } | null
  isScheduleModalOpen: boolean
  setIsScheduleModalOpen: (open: boolean) => void
  availablePlatforms: Platform[]
  connectedAccounts: any[]
}

const CUSTOM_MODE_CAPTION_ID = 'custom-mode-caption'

// Separate component that has access to the content store context
function ContentSuiteContent({
  clientId,
  client,
  setClient,
  projects,
  projectsLoading,
  setProjects,
  selectedProjectId,
  setSelectedProjectId,
  handleSendToScheduler,
  isSendingToScheduler,
  addingToProject,
  setAddingToProject,
  showNewProjectForm,
  setShowNewProjectForm,
  newProjectName,
  setNewProjectName,
  newProjectDescription,
  setNewProjectDescription,
  creatingProject,
  handleCreateProject,
  // Editing props
  isEditing,
  editingPost,
  loadingPost,
  updatingPost,
  handleCancelEdit,
  // Preloaded content props
  preloadedContent,
  // Message state
  message,
  // Schedule modal props
  isScheduleModalOpen,
  setIsScheduleModalOpen,
  availablePlatforms,
  connectedAccounts
}: ContentSuiteContentProps) {
  const { getAccessToken } = useAuth()
  const { 
    uploadedImages, 
    captions, 
    selectedCaptions, 
    postNotes, 
    activeImageId, 
    clearAll,
    setUploadedImages,
    setCaptions,
    setSelectedCaptions,
    setPostNotes,
    setActiveImageId,
    addImage,
    removeImage,
    replaceImage,
    contentFocus,
    setContentFocus,
    copyTone,
    setCopyTone,
    copyType,
    setCopyType,
    generateAICaptions,
    remixCaption,
    selectCaption,
    updateCaption,
    chatMode,
    chatMessages,
    chatInput,
    chatLoading,
    setChatMode,
    setChatInput,
    sendChatMessage,
    handleEnterChatMode,
    selectChatCaption,
    updateChatCaption
  } = useContentStore()
  const { contentIdeas, setContentIdeas } = useContentStore()
  
  const { user } = useAuth()
  
  // Image editor: which uploaded image is open in it
  const [editorImageId, setEditorImageId] = useState<string | null>(null)
  const editorImage = editorImageId ? uploadedImages.find(img => img.id === editorImageId) : undefined
  // ...or a blank design at this size
  const [blankDesignSize, setBlankDesignSize] = useState<'square' | 'portrait' | 'story' | 'landscape' | null>(null)
  const designableImage = (img?: { mediaType?: string; blobUrl?: string; uploadFailed?: boolean }) =>
    !!img && img.mediaType !== 'video' && !!img.blobUrl && !img.uploadFailed
  const activeDesignable = uploadedImages.find(img => img.id === activeImageId && designableImage(img))

  // Gallery picker state (lives here so setUploadedImages / setActiveImageId are in scope)
  const [galleryPickerOpen, setGalleryPickerOpen] = useState(false)

  const handleGalleryPhotoSelected = useCallback(async (mediaGalleryId: string) => {
    const accessToken = getAccessToken()
    try {
      const res = await fetch(
        `/api/media-gallery?clientId=${clientId}&limit=200&status=available`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      )
      const data = await res.json()
      const items: Array<{ id: string; media_url: string }> = data.items ?? data.gallery ?? []
      const item = items.find(i => i.id === mediaGalleryId)
      if (!item) return

      const mockFile = new File([], 'gallery-photo.jpg', { type: 'image/jpeg' })
      const imageId = `gallery-${mediaGalleryId}`
      setUploadedImages((prev: { preview: string; id: string; file?: File; blobUrl?: string }[]) => [
        ...prev,
        { id: imageId, file: mockFile, preview: item.media_url, blobUrl: item.media_url },
      ])
      setActiveImageId(imageId)
      setGalleryPickerOpen(false)
    } catch (err) {
      console.error('Failed to load gallery item:', err)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, getAccessToken, setUploadedImages, setActiveImageId])

  // State for refreshing content ideas
  const [refreshingIdeas, setRefreshingIdeas] = useState(false)
  const [showCreditDialog, setShowCreditDialog] = useState(false)
  const [creditDialogMessage, setCreditDialogMessage] = useState<string | null>(null)
  
  // State for caption generation
  const [generatingCaptions, setGeneratingCaptions] = useState(false)
  const [remixingCaption, setRemixingCaption] = useState<string | null>(null)
  const [bounceHelperText, setBounceHelperText] = useState(false)

  // Chat mode UI-only state (chatMode/chatMessages/chatInput/chatLoading now live in the shared store)
  const chatContainerRef = useRef<HTMLDivElement>(null)

  // Custom caption mode — the user writes the caption themselves. The text is kept as a
  // regular caption in the store (CUSTOM_MODE_CAPTION_ID) so previews and saving pick it up.
  const [customMode, setCustomMode] = useState(false)
  const customModeCaption = captions.find(cap => cap.id === CUSTOM_MODE_CAPTION_ID)
  const handleCustomModeCaptionChange = (text: string) => {
    setCaptions(
      customModeCaption
        ? captions.map(cap => (cap.id === CUSTOM_MODE_CAPTION_ID ? { ...cap, text } : cap))
        : [...captions, { id: CUSTOM_MODE_CAPTION_ID, text }]
    )
    setSelectedCaptions(text.trim() ? [CUSTOM_MODE_CAPTION_ID] : [])
  }
  const handleEnterCustomMode = () => {
    setChatMode(false)
    setCustomMode(true)
    if (customModeCaption?.text.trim()) setSelectedCaptions([CUSTOM_MODE_CAPTION_ID])
  }
  
  // State for scheduling
  const [isScheduling, setIsScheduling] = useState(false)
  // Set while a post waits for Zernio to compress its Instagram video
  const [mediaPreparingMessage, setMediaPreparingMessage] = useState<string | null>(null)

  // Left card mode: build a single post, or run the Content Agent.
  // ?mode=agent opens straight into the agent.
  const modeParam = useSearchParams()?.get('mode')
  const [leftMode, setLeftMode] = useState<'single' | 'agent'>(modeParam === 'agent' ? 'agent' : 'single')
  // The agent panel stays mounted once opened so a run or swipe survives toggling back
  const [agentOpened, setAgentOpened] = useState(leftMode === 'agent')
  const agentMode = leftMode === 'agent' && !isEditing
  const selectLeftMode = (mode: 'single' | 'agent') => {
    setLeftMode(mode)
    if (mode === 'agent') setAgentOpened(true)
  }

  // A Content Agent draft opened in the editor: its photo and caption load into
  // Single Post (as a Custom caption, so it's edited as written). Adding it to
  // the calendar or scheduling it from here takes it out of Drafts.
  const [editorDraft, setEditorDraft] = useState<AutopilotCandidate | null>(null)
  const loadDraftIntoEditor = useCallback((draft: AutopilotCandidate) => {
    const imageId = `draft-${draft.id}`
    setUploadedImages([{
      id: imageId,
      file: new File([], 'draft-photo.jpg', { type: 'image/jpeg' }),
      preview: draft.media_url,
      blobUrl: draft.media_url,
    }])
    setActiveImageId(imageId)
    setCaptions([{ id: CUSTOM_MODE_CAPTION_ID, text: publishedCaption(draft) }])
    setSelectedCaptions([CUSTOM_MODE_CAPTION_ID])
    setChatMode(false)
    setCustomMode(true)
    setEditorDraft(draft)
    setLeftMode('single')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const clearEditorDraft = useCallback(async () => {
    if (!editorDraft) return
    const draftId = editorDraft.id
    setEditorDraft(null)
    try {
      await fetch(`/api/autopilot/drafts/${draftId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${getAccessToken() ?? ''}` },
      })
    } catch (err) {
      console.error('Failed to remove the draft after adding it to the calendar:', err)
    }
  }, [editorDraft, getAccessToken])

  const sendToScheduler = async (
    selectedCaption: string,
    images: { preview: string; id: string; file?: File; blobUrl?: string }[]
  ) => {
    const added = await handleSendToScheduler(selectedCaption, images)
    if (added) await clearEditorDraft()
  }

  // ?draftId= opens a draft straight into the editor (from the Content Agent page)
  const draftIdParam = useSearchParams()?.get('draftId')
  useEffect(() => {
    if (!draftIdParam || isEditing) return
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`/api/autopilot/drafts?clientId=${clientId}`, {
          headers: { Authorization: `Bearer ${getAccessToken() ?? ''}` },
        })
        const data = await res.json()
        const draft = (data.drafts as AutopilotCandidate[] | undefined)?.find(d => d.id === draftIdParam)
        if (!cancelled && draft) loadDraftIntoEditor(draft)
      } catch (err) {
        console.error('Failed to load draft:', err)
      }
    })()
    return () => { cancelled = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftIdParam, clientId, isEditing])

  // State for Settings modal
  const [showSettingsModal, setShowSettingsModal] = useState(false)
  const [rulesLoading, setRulesLoading] = useState(false)
  const [savingRules, setSavingRules] = useState(false)
  const [rulesError, setRulesError] = useState<string | null>(null)
  const [rulesSuccess, setRulesSuccess] = useState<string | null>(null)
  const [rulesForm, setRulesForm] = useState({
    captionDos: '',
    captionDonts: '',
    brandVoiceExamples: '',
    brandTov: '',
    useBrandTov: true,
    useVoiceExamples: true,
    useCaptionRules: true,
  })
  const [initialRules, setInitialRules] = useState<typeof rulesForm | null>(null)
  const [tovMeta, setTovMeta] = useState<{ filename: string | null; updatedAt: string | null }>({ filename: null, updatedAt: null })
  const [transcribingTov, setTranscribingTov] = useState(false)

  // Handler for scheduling posts via modal
  // Every selected account goes into one Zernio post (e.g. Facebook + Instagram together)
  const handleScheduleFromModal = async (date: string, time: string, selectedPlatforms: Platform[]) => {
    if (selectedPlatforms.length === 0) {
      alert('Pick at least one account to schedule to')
      return
    }
    // No images = a text-only post (e.g. copy + an article link); some platforms need media
    const isTextOnly = !uploadedImages || uploadedImages.length === 0
    const needMedia = selectedPlatforms.filter(p => ['instagram', 'tiktok', 'youtube'].includes(String(p.type).toLowerCase()))
    if (isTextOnly && needMedia.length > 0) {
      alert(`${needMedia.map(p => p.name).join(', ')} ${needMedia.length > 1 ? 'need' : 'needs'} a photo or video. Upload one first, or post this to Facebook, LinkedIn or X only.`)
      return
    }
    const platformNames = selectedPlatforms.map(p => p.name).join(', ')

    const selectedCaption = selectedCaptions.length > 0
      ? captions.find(cap => cap.id === selectedCaptions[0])?.text
      : ''

    if (!selectedCaption || selectedCaption.trim() === '') {
      alert('Please provide a caption for your post')
      return
    }

    setIsScheduling(true)
    try {
      const accessToken = getAccessToken()
      
      // Text-only posts skip the media upload entirely
      let imageUrl: string | null = null
      let allMediaUrls: string[] = []
      let lateMediaUrl: string | undefined

      if (!isTextOnly) {
        // Get the active image
        const activeImage = uploadedImages[0]
        imageUrl = activeImage.blobUrl || activeImage.preview

        // Validate image URL
        if (!imageUrl) {
          throw new Error('No image URL available. Please wait for the image to finish uploading.')
        }

        if (!imageUrl.startsWith('https://')) {
          if (imageUrl.startsWith('data:')) {
            const base64Size = Math.round((imageUrl.length * 3) / 4 / (1024 * 1024))
            throw new Error(`Image is still processing (${base64Size}MB). Please wait and try again.`)
          }
          if (imageUrl.startsWith('blob:')) {
            throw new Error('Image is still uploading. Please wait and try again.')
          }
          throw new Error('Invalid image format. Please re-upload the image.')
        }

        // Every photo goes into the post; schedule-post re-hosts photos 2+ on LATE from media_urls
        const mediaUrls = uploadedImages.map(img => img.blobUrl || img.preview)
        if (mediaUrls.some(url => !url?.startsWith('https://'))) {
          throw new Error('Photos are still uploading. Please wait and try again.')
        }
        allMediaUrls = mediaUrls as string[]

        // Step 1: Upload image to LATE
        console.log('Uploading image to LATE...')
        let imageData = imageUrl
      
        // Convert blob URL to base64 if needed
        if (imageUrl.startsWith('blob:')) {
          try {
            const response = await fetch(imageUrl)
            const blob = await response.blob()
            const reader = new FileReader()
            imageData = await new Promise<string>((resolve, reject) => {
              reader.onloadend = () => resolve(reader.result as string)
              reader.onerror = reject
              reader.readAsDataURL(blob)
            })
          } catch (error) {
            console.error('Blob conversion failed:', error)
            throw new Error('Failed to process image')
          }
        }

        const mediaResponse = await fetch('/api/late/upload-media', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${accessToken}`
          },
          body: JSON.stringify({ imageBlob: imageData })
        })

        if (!mediaResponse.ok) {
          const errorText = await mediaResponse.text()
          console.error('Media upload error:', errorText)
          throw new Error('Failed to upload image to LATE')
        }

        lateMediaUrl = (await mediaResponse.json()).lateMediaUrl
        console.log('✅ Image uploaded to LATE successfully')
      }

      // Step 2: Format date and time for LATE API
      // Convert time from HH:MM format to 24-hour format
      const [hours, minutes] = time.split(':')
      const hour24 = parseInt(hours, 10)
      const minute24 = parseInt(minutes, 10)
      
      const scheduledDateTime = new Date(date)
      scheduledDateTime.setHours(hour24, minute24, 0, 0)
      
      const scheduledDateStr = scheduledDateTime.toISOString().split('T')[0]
      const scheduledTimeStr = `${hour24.toString().padStart(2, '0')}:${minute24.toString().padStart(2, '0')}:00`
      const scheduledDateTimeStr = `${scheduledDateStr}T${scheduledTimeStr}`

      // Step 3: Find the selected accounts (by account id: a client can have two on one platform)
      const selectedAccounts = selectedPlatforms.map(p => {
        const account = connectedAccounts.find(acc => acc._id === p.id)
        if (!account) throw new Error(`No account found for ${p.name}`)
        return account
      })

      // Step 4: Add to calendar database FIRST (so we have a real UUID postId)
      const scheduledTime = `${hour24.toString().padStart(2, '0')}:${minute24.toString().padStart(2, '0')}`
      const scheduledPostData = {
        client_id: clientId,
        project_id: selectedProjectId,
        caption: selectedCaption,
        image_url: imageUrl,
        media_urls: allMediaUrls.length > 1 ? allMediaUrls : null,
        scheduled_date: date,
        scheduled_time: scheduledTime,
        post_notes: '',
      }

      const calendarResponse = await fetch('/api/calendar/scheduled', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`
        },
        body: JSON.stringify({
          scheduledPost: scheduledPostData
        })
      })

      if (!calendarResponse.ok) {
        const errorData = await calendarResponse.json()
        console.error('Failed to add to calendar:', errorData)
        throw new Error('Failed to create calendar scheduled post')
      }

      const calendarResult = await calendarResponse.json()
      const calendarPostId = calendarResult.post?.id
      
      if (!calendarPostId) {
        throw new Error('Failed to get post ID from calendar response')
      }

      console.log('✅ Post added to calendar database with ID:', calendarPostId)

      // Step 5: Schedule via LATE API using the real UUID postId
      console.log('Scheduling post via LATE API...')
      // Waits (and asks again) while Zernio compresses an oversized video for Instagram
      const scheduleResponse = await postToSchedule(
        {
          postId: calendarPostId,
          caption: selectedCaption,
          lateMediaUrl: lateMediaUrl,
          scheduledDateTime: scheduledDateTimeStr,
          selectedAccounts,
          clientId: clientId
        },
        accessToken,
        { onWaiting: (info) => setMediaPreparingMessage(info.message) }
      ).finally(() => setMediaPreparingMessage(null))

      if (!scheduleResponse.ok) {
        if (scheduleResponse.status === 403) {
          const errorBody = await scheduleResponse.json().catch(() => null)
          const errorMessage =
            errorBody?.error ||
            'Social media posting is not available on the free plan. Please upgrade to post to social media.'
          alert(errorMessage)
          return
        }

        const errorBody = await scheduleResponse.json().catch(() => null)
        console.error('LATE scheduling error:', errorBody)
        throw new Error(errorBody?.error || 'Failed to schedule post via LATE')
      }

      const scheduleResult = await scheduleResponse.json()
      console.log('✅ Post scheduled successfully via LATE API')
      const failed: Array<{ name: string; platform: string; error: string }> = scheduleResult.failedPlatforms ?? []

      // Close modal and show success
      setIsScheduleModalOpen(false)
      await clearEditorDraft()
      // Note: message state is in parent, so we'll use alert for now
      if (failed.length > 0) {
        const scheduledIds: string[] = scheduleResult.scheduledAccountIds ?? []
        const okNames = selectedPlatforms.filter(p => scheduledIds.includes(p.id)).map(p => p.name).join(', ')
        alert(`Post scheduled for ${date} at ${time} to ${okNames || 'some accounts'}, but not to:\n${failed.map(f => `• ${f.name} (${f.platform}): ${f.error}`).join('\n')}`)
      } else {
        alert(`Post scheduled successfully for ${date} at ${time} to ${platformNames}!`)
      }

    } catch (error) {
      console.error('Error scheduling post:', error)
      alert(`Failed to schedule post: ${error instanceof Error ? error.message : 'Unknown error'}`)
    } finally {
      setIsScheduling(false)
    }
  }

  // Function to refresh/generate new content ideas
  const handleRefreshIdeas = async () => {
    if (!clientId) {
      alert('Client ID not found. Please refresh the page and try again.')
      return
    }

    setRefreshingIdeas(true)
    try {
      const accessToken = getAccessToken()
      
      if (!accessToken) {
        throw new Error('Authentication required. Please log in and try again.')
      }

      const response = await fetch('/api/ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          action: 'generate_content_ideas',
          clientId: clientId,
        }),
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Network error' }))
        const errorMessage = errorData.error || `Server error (${response.status})`
        
        // Check if it's an insufficient credits error (only classify on an actual
        // credit-related server message, not any 403 — see handleGenerateCaptions)
        if (errorMessage.includes('AI credit')) {
          setCreditDialogMessage(errorMessage)
          setShowCreditDialog(true)
          setRefreshingIdeas(false)
          return
        }
        
        throw new Error(errorMessage)
      }

      const data = await response.json()

      if (data.success && data.ideas && Array.isArray(data.ideas)) {
        if (data.ideas.length === 0) {
          alert('No content ideas were generated. Please try again.')
          return
        }

        setContentIdeas(data.ideas)
        console.log('Content ideas refreshed successfully:', data.ideas)
      } else {
        throw new Error('Invalid response format from server')
      }
    } catch (error) {
      console.error('Failed to refresh content ideas:', error)
      const errorMessage = error instanceof Error ? error.message : 'An unexpected error occurred'
      alert(`Failed to refresh content ideas: ${errorMessage}`)
    } finally {
      setRefreshingIdeas(false)
    }
  }

  // Helper function to get selected caption from store
  const getSelectedCaption = () => {
    if (selectedCaptions.length > 0) {
      const selectedCaption = captions.find(cap => cap.id === selectedCaptions[0])
      return selectedCaption?.text || ''
    }
    return ''
  }

  // Function to update content store with custom caption before saving
  const updateContentStoreForSaving = (customCaption?: string) => {
    if (customCaption && customCaption.trim()) {
      // Update the content store with the custom caption
      const captionId = selectedCaptions[0] || 'custom-caption-1'
      let updatedCaptions = captions.map(cap => 
        cap.id === captionId ? { ...cap, text: customCaption } : cap
      )
      
      // If no caption exists, create a new one
      if (updatedCaptions.length === 0 || !captions.find(cap => cap.id === captionId)) {
        updatedCaptions = [
          ...updatedCaptions,
          {
            id: captionId,
            text: customCaption
          }
        ]
      }
      
      // Update the content store
      setCaptions(updatedCaptions)
      if (!selectedCaptions.includes(captionId)) {
        setSelectedCaptions([captionId])
      }
    }
  }

  // State to track custom caption from SocialPreviewColumn
  const [customCaptionFromPreview, setCustomCaptionFromPreview] = useState('')
  

  // Handle custom caption changes from SocialPreviewColumn
  const handleCustomCaptionChange = (customCaption: string) => {
    setCustomCaptionFromPreview(customCaption)
  }

  // Get active image for caption generation
  const activeImage = uploadedImages.find(img => img.id === activeImageId)
  const isVideoSelected = activeImage?.mediaType === 'video'

  // Handler for generating AI captions
  const handleGenerateCaptions = async () => {
    // No media = text-only post (e.g. resharing an article link), written from Post Notes alone
    if (!activeImage && !postNotes.trim()) {
      alert('Upload media, or add Post Notes / paste an article link, first')
      return
    }

    // For videos, require post notes since we can't analyze video content
    if (isVideoSelected && !postNotes.trim()) {
      alert('Post Notes are required when generating captions for videos. Please add notes describing your video content.')
      return
    }

    setGeneratingCaptions(true)
    try {
      const accessToken = getAccessToken()
      if (!accessToken) {
        throw new Error('Authentication required. Please log in again.')
      }

      // For videos: Generate captions based only on post notes (no visual analysis)
      // For images: Generate captions with AI vision analysis + post notes
      if (isVideoSelected || !activeImage) {
        await generateAICaptions(activeImage?.id ?? null, postNotes.trim(), copyType, accessToken)
      } else {
        const aiContext = postNotes?.trim() || 'Generate engaging social media captions for this content.'
        await generateAICaptions(activeImage.id, aiContext, copyType, accessToken)
      }
    } catch (error) {
      console.error('Failed to generate captions:', error)
      if (error instanceof Error && error.message === 'INSUFFICIENT_CREDITS') {
        const details = (error as Error & { details?: string }).details
        setCreditDialogMessage(details || null)
        setShowCreditDialog(true)
      } else {
        alert(`Failed to generate captions: ${error instanceof Error ? error.message : 'Unknown error'}`)
      }
    } finally {
      setGeneratingCaptions(false)
    }
  }

  // Handler for remixing captions
  const handleRemixCaption = async (captionId: string) => {

    setRemixingCaption(captionId)
    try {
      const accessToken = getAccessToken()
      if (!accessToken) {
        throw new Error('Authentication required. Please log in again.')
      }

      await remixCaption(captionId, accessToken)
    } catch (error) {
      console.error('Failed to remix caption:', error)
      alert(`Failed to remix caption: ${error instanceof Error ? error.message : 'Unknown error'}`)
    } finally {
      setRemixingCaption(null)
    }
  }

  // Load AI caption rules from API
  const loadCaptionRules = useCallback(async () => {
    setRulesError(null)
    setRulesSuccess(null)

    if (!clientId) {
      setRulesError('Client not found. Please refresh and try again.')
      return
    }

    const token = getAccessToken()
    if (!token) {
      setRulesError('Authentication required. Please log in again.')
      return
    }

    setRulesLoading(true)
    try {
      const response = await fetch(`/api/clients/${clientId}`, {
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      })

      if (!response.ok) {
        let message = 'Failed to load AI caption rules.'
        try {
          const data = await response.json()
          if (typeof data?.error === 'string') {
            message = data.error
          }
        } catch (_) {}
        throw new Error(message)
      }

      const data = await response.json()
      const client = data?.client ?? {}

      const nextRules = {
        captionDos: client.caption_dos || '',
        captionDonts: client.caption_donts || '',
        brandVoiceExamples: client.brand_voice_examples || '',
        brandTov: client.brand_tov || '',
        useBrandTov: client.use_brand_tov !== false,
        useVoiceExamples: client.use_voice_examples !== false,
        useCaptionRules: client.use_caption_rules !== false,
      }

      setRulesForm(nextRules)
      setInitialRules(nextRules)
      setTovMeta({ filename: client.brand_tov_source_filename || null, updatedAt: client.brand_tov_updated_at || null })
    } catch (error) {
      setRulesError(error instanceof Error ? error.message : 'Failed to load AI caption rules.')
    } finally {
      setRulesLoading(false)
    }
  }, [clientId, getAccessToken])

  // Save AI caption rules to database
  const handleSaveCaptionRules = useCallback(async () => {
    setRulesError(null)
    setRulesSuccess(null)

    if (!clientId) {
      setRulesError('Client not found. Please refresh and try again.')
      return
    }

    const token = getAccessToken()
    if (!token) {
      setRulesError('Authentication required. Please log in again.')
      return
    }

    setSavingRules(true)
    try {
      const response = await fetch(`/api/clients/${clientId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          caption_dos: rulesForm.captionDos,
          caption_donts: rulesForm.captionDonts,
          brand_voice_examples: rulesForm.brandVoiceExamples,
          use_brand_tov: rulesForm.useBrandTov,
          use_voice_examples: rulesForm.useVoiceExamples,
          use_caption_rules: rulesForm.useCaptionRules,
          // Only send the guide when edited, so its updated date stays meaningful
          ...(initialRules?.brandTov !== rulesForm.brandTov ? { brand_tov: rulesForm.brandTov } : {}),
        }),
      })

      if (!response.ok) {
        let message = 'Failed to update AI caption rules.'
        try {
          const data = await response.json()
          if (typeof data?.error === 'string') {
            message = data.error
          }
        } catch (_) {}
        throw new Error(message)
      }

      const data = await response.json()
      const updatedClient = data?.client ?? {}
      const nextRules = {
        captionDos: updatedClient.caption_dos || rulesForm.captionDos,
        captionDonts: updatedClient.caption_donts || rulesForm.captionDonts,
        brandVoiceExamples: updatedClient.brand_voice_examples || rulesForm.brandVoiceExamples,
        brandTov: updatedClient.brand_tov ?? rulesForm.brandTov,
        useBrandTov: updatedClient.use_brand_tov ?? rulesForm.useBrandTov,
        useVoiceExamples: updatedClient.use_voice_examples ?? rulesForm.useVoiceExamples,
        useCaptionRules: updatedClient.use_caption_rules ?? rulesForm.useCaptionRules,
      }

      setRulesForm(nextRules)
      setInitialRules(nextRules)
      setTovMeta({ filename: updatedClient.brand_tov_source_filename ?? null, updatedAt: updatedClient.brand_tov_updated_at ?? null })
      setClient(prev => prev ? {
        ...prev,
        caption_dos: nextRules.captionDos,
        caption_donts: nextRules.captionDonts,
        brand_voice_examples: nextRules.brandVoiceExamples,
        brand_tov: nextRules.brandTov,
      } : prev)
      setRulesSuccess('AI caption rules updated successfully.')
    } catch (error) {
      setRulesError(error instanceof Error ? error.message : 'Failed to update AI caption rules.')
    } finally {
      setSavingRules(false)
    }
  }, [clientId, getAccessToken, rulesForm, initialRules])

  // Upload a Tone of Voice document — the server transcribes it to markdown and saves it
  const handleTovUpload = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !clientId) return

    setRulesError(null)
    setRulesSuccess(null)

    const token = getAccessToken()
    if (!token) {
      setRulesError('Authentication required. Please log in again.')
      return
    }

    setTranscribingTov(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const response = await fetch(`/api/clients/${clientId}/tone-of-voice`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
        body: formData,
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(typeof data?.error === 'string' ? data.error : 'Failed to transcribe tone of voice document.')
      }

      const updatedClient = data.client ?? {}
      const brandTov = updatedClient.brand_tov || ''
      setRulesForm(prev => ({ ...prev, brandTov, useBrandTov: true }))
      // The guide is already saved server-side; keep other unsaved edits flagged
      setInitialRules(prev => prev ? { ...prev, brandTov } : prev)
      setTovMeta({ filename: updatedClient.brand_tov_source_filename ?? file.name, updatedAt: updatedClient.brand_tov_updated_at ?? null })
      setClient(prev => prev ? { ...prev, brand_tov: brandTov } : prev)
      setRulesSuccess('Tone of Voice transcribed and saved. Review the markdown below and edit if needed.')
    } catch (error) {
      setRulesError(error instanceof Error ? error.message : 'Failed to transcribe tone of voice document.')
    } finally {
      setTranscribingTov(false)
    }
  }, [clientId, getAccessToken])

  // Update a field in the rules form
  const updateRulesField = useCallback(<K extends keyof typeof rulesForm>(field: K, value: (typeof rulesForm)[K]) => {
    setRulesForm(prev => ({
      ...prev,
      [field]: value,
    }))
  }, [])

  // Check if rules have changed
  const hasRuleChanges =
    initialRules === null ||
    initialRules.captionDos !== rulesForm.captionDos ||
    initialRules.captionDonts !== rulesForm.captionDonts ||
    initialRules.brandVoiceExamples !== rulesForm.brandVoiceExamples ||
    initialRules.brandTov !== rulesForm.brandTov ||
    initialRules.useBrandTov !== rulesForm.useBrandTov ||
    initialRules.useVoiceExamples !== rulesForm.useVoiceExamples ||
    initialRules.useCaptionRules !== rulesForm.useCaptionRules

  // Load caption rules when modal opens
  useEffect(() => {
    if (showSettingsModal) {
      loadCaptionRules()
    }
  }, [showSettingsModal, loadCaptionRules])

  // Clear error/success messages when modal closes
  useEffect(() => {
    if (!showSettingsModal) {
      setRulesError(null)
      setRulesSuccess(null)
    }
  }, [showSettingsModal])

  // Auto-scroll chat to bottom when messages change
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight
    }
  }, [chatMessages])

  // Chat mode starts on the "Generate Text" button (with optional Post Notes as the prompt)
  // rather than auto-generating. initializeChat/sendChatMessage/handleEnterChatMode/selectChatCaption
  // live in the shared content store so the calendar creation modal can reuse the same implementation.
  const handleStartChat = useCallback(() => {
    const accessToken = getAccessToken()
    handleEnterChatMode(accessToken || undefined).catch((error: unknown) => {
      if (error instanceof Error && error.message === 'INSUFFICIENT_CREDITS') {
        const details = (error as Error & { details?: string }).details
        setCreditDialogMessage(details || null)
        setShowCreditDialog(true)
      }
    })
  }, [getAccessToken, handleEnterChatMode])

  // Shared "Generate Text" action for the notes box — Standard fills the caption cards,
  // Chat starts the conversation (the box then becomes the refinement input at the bottom)
  const isGeneratingText = chatMode ? chatLoading : generatingCaptions
  const showChatWindow = chatMode && !customMode && chatMessages.length > 0
  // Prompt box glides down to become the chat refine input once the conversation starts
  const inputGlide = useInputGlide(showChatWindow, chatContainerRef)
  const handleGenerateText = () => {
    if (chatMode) {
      inputGlide.captureStart()
      handleStartChat()
    } else {
      handleGenerateCaptions()
    }
  }

  // Helper functions for Content Focus and Copy Tone
  const getContentFocusDisplayText = (focus: ContentFocus): string => {
    switch (focus) {
      case 'main-focus':
        return 'Main focus'
      case 'supporting':
        return 'Supporting'
      case 'background':
        return 'Background'
      case 'none':
        return 'None'
      default:
        return 'Main focus'
    }
  }

  const getCopyToneDisplayText = (tone: CopyTone): string => {
    switch (tone) {
      case 'promotional':
        return 'Promotional'
      case 'educational':
        return 'Educational'
      case 'personal':
        return 'Personal'
      case 'testimonial':
        return 'Testimonial'
      case 'engagement':
        return 'Engagement'
      default:
        return 'Promotional'
    }
  }

  // Media upload handlers
  // Upload in parallel; only the first file of a batch becomes the active (previewed) photo
  const addMediaFiles = async (fileList: FileList | null) => {
    if (!fileList) return
    const files = Array.from(fileList).filter(
      file => file.type.startsWith('image/') || file.type.startsWith('video/')
    )
    await Promise.all(files.map((file, i) => addImage(file, { activate: i === 0 })))
  }

  const handleMediaUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const uploads = addMediaFiles(event.target.files)
    // Reset so re-selecting the same file still fires onChange
    event.target.value = ''
    await uploads
  }

  const handleDragOver = (event: React.DragEvent) => {
    event.preventDefault()
  }

  const handleDrop = async (event: React.DragEvent) => {
    event.preventDefault()
    await addMediaFiles(event.dataTransfer.files)
  }


  // Clear all content when component mounts (reload) - but not when editing
  useEffect(() => {
    if (!isEditing) {
      clearAll();
    }
  }, [isEditing]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pre-populate form when editing post
  useEffect(() => {
    if (isEditing && editingPost && !loadingPost) {
      console.log('🔄 Pre-populating form with post data:', editingPost);
      
      // Set caption
      if (editingPost.caption) {
        const captionId = "edit-caption-1";
        setCaptions([{
          id: captionId,
          text: editingPost.caption
        }]);
        setSelectedCaptions([captionId]);
      }
      
      const existingMediaUrls: string[] = Array.isArray(editingPost.media_urls) ? editingPost.media_urls : [];
      if (existingMediaUrls.length > 1) {
        const existingImages = existingMediaUrls.map((url, i) => ({
          id: `edit-image-${i + 1}`,
          file: new File([], `existing-image-${i + 1}.jpg`, { type: 'image/jpeg' }),
          preview: url,
          blobUrl: url,
          mediaType: isVideoUrl(url) ? ('video' as const) : ('image' as const),
          notes: i === 0 ? (editingPost.notes || '') : '',
        }));
        setUploadedImages(existingImages);
        setActiveImageId(existingImages[0].id);
      } else if (editingPost.image_url) {
        // Create a mock file for the existing image
        const mockFile = new File([], 'existing-image.jpg', { type: 'image/jpeg' });
        const imageId = "edit-image-1";
        
        setUploadedImages([{
          id: imageId,
          file: mockFile,
          preview: editingPost.image_url,
          notes: editingPost.notes || ''
        }]);
        setActiveImageId(imageId);
      }
      
      // Set post notes
      if (editingPost.notes) {
        setPostNotes(editingPost.notes);
      }
    }
  }, [isEditing, editingPost, loadingPost]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pre-load content from content inbox
  useEffect(() => {
    if (preloadedContent && !isEditing) {
      console.log('🔄 Pre-loading content from inbox:', preloadedContent);
      
      // Set image
      if (preloadedContent.image) {
        // Create a mock file for the uploaded image
        const mockFile = new File([], preloadedContent.fileName, { type: 'image/jpeg' });
        const imageId = "inbox-image-1";
        
        setUploadedImages([{
          id: imageId,
          file: mockFile,
          preview: preloadedContent.image,
          notes: preloadedContent.notes
        }]);
        setActiveImageId(imageId);
      }
      
      // Set post notes from client
      if (preloadedContent.notes) {
        setPostNotes(preloadedContent.notes);
      }
    }
  }, [preloadedContent, isEditing]); // eslint-disable-line react-hooks/exhaustive-deps

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleAddToProject = async (post: any, projectId: string) => {
    console.log('handleAddToProject called with post ID:', post?.id, 'project ID:', projectId);
    
    if (!projectId) {
      console.error('No project selected');
      alert('Please select a project first');
      return;
    }
    
    // Set loading state for this specific project
    setAddingToProject(projectId);
    
    // Get access token at the start of the function
    const accessToken = getAccessToken();
    
    try {
      let imageData = post.generatedImage;
      
      // Convert base64 to blob URL if needed
      if (imageData && imageData.startsWith('data:image/')) {
        try {
          console.log('🔄 Converting base64 image to blob URL for project...')
          
          // Extract MIME type from base64 string
          const mimeType = imageData.match(/data:([^;]+)/)?.[1] || 'image/jpeg'
          
          // Upload to Vercel Blob via API
          const filename = `project-${projectId}-${Date.now()}.${mimeType.split('/')[1] || 'jpg'}`
          
          const uploadResponse = await fetch('/api/upload-image', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${accessToken}`,
            },
            body: JSON.stringify({
              imageData: imageData,
              filename: filename
            })
          })
          
          if (uploadResponse.ok) {
            const uploadResult = await uploadResponse.json()
            imageData = uploadResult.url
            console.log('✅ Image converted to blob URL for project:', imageData)
          } else {
            const errorData = await uploadResponse.json()
            console.error('❌ Upload failed for project:', errorData)
            throw new Error(errorData.error || 'Upload failed')
          }
        } catch (error) {
          console.error('❌ Error converting image for project:', error)
          console.warn('⚠️ Using original image data')
        }
      }
      // Only convert blob URLs, not base64 strings
      else if (imageData && imageData.startsWith('blob:')) {
        try {
          const response = await fetch(imageData);
          const blob = await response.blob();
          const reader = new FileReader();
          
          imageData = await new Promise((resolve, reject) => {
            reader.onloadend = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
        } catch (error) {
          console.error('Blob conversion failed, using existing data:', error);
          // If blob conversion fails, continue without image
          imageData = null;
        }
      }
      
      // Add to project with converted or existing image
      const response = await fetch('/api/projects/add-post', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`
        },
        body: JSON.stringify({
          projectId,
          post: {
            ...post,
            clientId: clientId, // Make sure clientId is included
            generatedImage: imageData
          }
        })
      });
      
      if (response.ok) {
        alert('Post added to project successfully!');
        // Clear all content after successful add
        clearAll();
      } else {
        const error = await response.text();
        alert('Failed to add post: ' + error);
      }
      
    } catch (error) {
      console.error('Failed to add to project:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      alert(`Error adding post to project: ${errorMessage}`);
    } finally {
      // Clear loading state
      setAddingToProject(null);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <MediaPreparingBanner message={mediaPreparingMessage} />
      {/* Action bar */}
      {isEditing && (
        <div className="mx-3 mt-3 md:mx-6 md:mt-4 rounded-2xl border border-gray-200/80 bg-white/85 px-4 py-3 shadow-card backdrop-blur-xl flex items-center justify-between">
          <div>
            <h1 className="text-[17px] font-semibold text-gray-900">Edit Post</h1>
            <p className="text-sm text-gray-500">Edit your scheduled post content</p>
          </div>
          <Button
            onClick={handleCancelEdit}
            variant="outline"
            className="text-gray-700"
          >
            <X className="w-4 h-4 mr-2" />
            Cancel Edit
          </Button>
        </div>
      )}

      {/* Edit Banner */}
      {isEditing && (
        <div className="mx-3 mt-3 md:mx-6 rounded-xl bg-blue-50/80 border border-blue-200/80 px-4 py-2.5">
          <div className="flex items-center">
            <Edit3 className="w-5 h-5 text-blue-600 mr-2" />
            <p className="text-sm text-blue-800">
              <strong>Editing scheduled post</strong> - Changes will update your calendar and may require reapproval
            </p>
          </div>
        </div>
      )}

      {/* Edit Instructions */}
      {isEditing && (
        <div className="mx-3 mt-3 md:mx-6 rounded-xl bg-emerald-50/80 border border-emerald-200/80 px-4 py-2.5">
          <div className="flex items-center">
            <div className="w-2 h-2 bg-green-500 rounded-full mr-3"></div>
            <p className="text-sm text-green-800">
              <strong>Update Mode:</strong> Use the &quot;Update Post&quot; button below to save your changes. This will update the existing post in your calendar.
            </p>
          </div>
        </div>
      )}


      {/* Loading State for Post */}
      {loadingPost && (
        <div className="bg-white border-b border-gray-200 px-6 py-8">
          <div className="flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-gray-400 mr-2" />
            <span className="text-gray-600">Loading post for editing...</span>
          </div>
        </div>
      )}

      {/* Success/Error Message Banner */}
      {message && (
        <div className={`border-b px-6 py-4 ${
          message.type === 'success' 
            ? 'bg-green-50 border-green-200' 
            : 'bg-red-50 border-red-200'
        }`}>
          <div className="flex items-center max-w-7xl mx-auto">
            {message.type === 'success' ? (
              <CheckCircle className="w-5 h-5 text-green-600 mr-3 flex-shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 text-red-600 mr-3 flex-shrink-0" />
            )}
            <span className={`font-medium ${
              message.type === 'success' ? 'text-green-800' : 'text-red-800'
            }`}>
              {message.text}
            </span>
          </div>
        </div>
      )}

      {/* Top Section: Content Ideas - Full Width */}
      <div className="w-full">
        <div className="px-3 py-3 md:px-6 md:py-4">
          <ContentIdeasColumn />
        </div>
      </div>

      {/* Full-width Generated Ideas Section */}
      {contentIdeas.length > 0 && (
        <div className="w-full">
          <div className="px-3 py-3 md:px-6 md:py-4">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-[17px] font-semibold tracking-[-0.012em] text-gray-900">Generated Ideas</h2>
              </div>
              <Button
                onClick={handleRefreshIdeas}
                disabled={refreshingIdeas}
                variant="outline"
                className="flex items-center gap-2 bg-white hover:bg-gray-50"
              >
                {refreshingIdeas ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Refreshing...
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-4 h-4" />
                    Refresh Ideas
                  </>
                )}
              </Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {contentIdeas.map((idea, index) => (
                <div key={index} className="h-full rounded-2xl border border-gray-200/80 bg-white p-4 shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-sky-200 hover:shadow-card-hover">
                  <div className="space-y-2">
                    <div className="flex items-start space-x-3">
                      <div className="flex-shrink-0 w-8 h-8 bg-gradient-ai rounded-xl flex items-center justify-center shadow-sm">
                        <span className="text-white font-semibold text-sm">{index + 1}</span>
                      </div>
                      <div className="flex-1">
                        <h3 className="text-[15px] font-semibold leading-snug tracking-[-0.01em] text-gray-900 mb-2">{idea.idea}</h3>
                      </div>
                    </div>
                    <div className="space-y-3 ml-2">
                      <div className="flex items-start space-x-2">
                        <div className="flex-shrink-0 w-5 h-5 text-orange-500 mt-0.5">
                          <Lightbulb className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-extrabold text-gray-800 mb-0.5">Marketing Angle</p>
                          <p className="text-sm text-gray-600 break-words whitespace-normal">{idea.angle}</p>
                        </div>
                      </div>
                      <div className="flex items-start space-x-2">
                        <div className="flex-shrink-0 w-5 h-5 text-green-500 mt-0.5">
                          <Clock className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-extrabold text-gray-800 mb-0.5">Post Example</p>
                          <p className="text-sm text-gray-600 break-words whitespace-normal">{idea.timing}</p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Main Content: Two Columns (2/3 and 1/3) */}
      <div className="w-full">
        <div className="px-3 py-3 md:px-6 md:py-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
            {/* Left Column: 2/3 width - Contains All Left Side Elements in One Card */}
            <div className="lg:col-span-2 flex min-w-0">
              {/* Consolidated Card - All Left Side Elements */}
              {/* overflow-clip in agent mode so the swipe actions can stick to the viewport */}
              <Card className={`flex flex-col w-full h-full min-h-[600px] ${agentMode ? 'overflow-clip' : 'overflow-hidden'}`}>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 px-4 md:px-6">
                  {isEditing ? (
                    <CardTitle className="card-title-26">Content Creation</CardTitle>
                  ) : (
                    <div role="tablist" aria-label="Content creation mode" className="inline-flex rounded-full border border-gray-200/80 bg-white p-1 shadow-xs">
                      {([
                        { mode: 'single', label: 'Single Post', icon: <FileText className="w-4 h-4" /> },
                        { mode: 'agent', label: 'Content Agent', icon: <Bot className="w-4 h-4" /> },
                      ] as const).map(({ mode, label, icon }) => (
                        <button
                          key={mode}
                          type="button"
                          role="tab"
                          aria-selected={leftMode === mode}
                          onClick={() => selectLeftMode(mode)}
                          className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px] font-medium transition-colors ${
                            leftMode === mode
                              ? mode === 'agent' ? 'bg-gradient-ai text-white shadow-sm' : 'bg-blue-600 text-white shadow-sm'
                              : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                          }`}
                        >
                          {icon}
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-col items-end gap-1">
                    {!client?.brand_voice_examples && !client?.caption_dos && !client?.caption_donts && !client?.brand_tov && (
                      <button
                        onClick={() => setShowSettingsModal(true)}
                        className="flex items-center gap-1 text-xs text-orange-600 font-medium bg-orange-50 border border-orange-200 rounded-full px-2 py-0.5 hover:bg-orange-100 transition-colors"
                      >
                        <AlertCircle className="w-3 h-3 flex-shrink-0" />
                        Configure Your Brand Voice
                      </button>
                    )}
                    <div className="relative">
                      <Button
                        variant="ghost"
                        onClick={() => setShowSettingsModal(true)}
                        aria-label="Edit AI caption rules"
                        className="text-gray-500 hover:text-gray-800"
                      >
                        <Settings className="w-4 h-4 mr-2" />
                        Settings
                      </Button>
                      {!client?.brand_voice_examples && !client?.caption_dos && !client?.caption_donts && !client?.brand_tov && (
                        <span className="absolute top-1 left-1 w-2 h-2 rounded-full bg-red-500 pointer-events-none" />
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className={agentMode ? 'hidden' : 'flex-1 flex flex-col overflow-y-auto'}>
                  {editorDraft && (
                    <div className="mb-4 flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2">
                      <FileText className="h-4 w-4 shrink-0 text-blue-600" />
                      <p className="flex-1 text-xs text-blue-900">
                        Editing a Content Agent draft. Adding it to the calendar or scheduling it removes it from Drafts.
                      </p>
                      <button
                        type="button"
                        onClick={() => { setEditorDraft(null); selectLeftMode('agent') }}
                        className="text-xs font-medium text-blue-700 hover:text-blue-900 whitespace-nowrap"
                      >
                        Back to drafts
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditorDraft(null)}
                        aria-label="Keep in drafts and stop tracking"
                        title="Keep it in Drafts — posts from here won't remove it"
                        className="text-blue-400 hover:text-blue-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                  {/* Top Section - Natural Height */}
                  <div className="space-y-6">
                    {/* Upload Media Section */}
                    <div>
                      <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-gray-900 mb-3">Upload Media</h3>
                  {/* Top Row: Square Upload Box + Thumbnails + Dropdowns */}
                  <div className="grid grid-cols-1 lg:grid-cols-[200px_1fr_320px] gap-4 mb-4 items-start">
                    {/* Square Upload Box on Left */}
                    <div className="flex flex-col gap-2 w-full lg:w-[200px]">
                      <div
                        className="rounded-2xl p-4 text-center transition-colors cursor-pointer w-full lg:w-[200px] h-[140px] lg:h-[200px] flex flex-col items-center justify-center bg-gradient-to-br from-blue-600 to-cyan-400 shadow-button ring-1 ring-white/30 hover:brightness-105"
                        onDragOver={handleDragOver}
                        onDrop={handleDrop}
                        onClick={() => document.getElementById('media-upload-v2')?.click()}
                      >
                        <div className="flex flex-col items-center gap-1.5 text-white">
                          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/20 ring-1 ring-white/40 backdrop-blur-sm">
                            <Plus className="h-6 w-6" />
                          </span>
                          <span className="text-[13px] font-semibold">Add photos or video</span>
                          <span className="text-[11px] text-white/80">Click or drop files</span>
                        </div>
                        <input
                          id="media-upload-v2"
                          type="file"
                          multiple
                          accept="image/*,video/*"
                          onChange={handleMediaUpload}
                          className="hidden"
                        />
                      </div>
                      {/* Design Studio — edit a photo or start from a blank canvas */}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            data-testid="design-studio-button"
                            className="relative flex items-center justify-center gap-1.5 w-full py-2 text-sm font-semibold text-white rounded-lg bg-gradient-to-r from-blue-600 to-cyan-500 hover:opacity-90 shadow-sm transition-opacity"
                          >
                            <Wand2 className="w-4 h-4" />
                            Design Studio
                            <span className="absolute -top-2 -right-2 rounded-full bg-amber-400 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-950 shadow">
                              New
                            </span>
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="w-64">
                          {activeDesignable && (
                            <>
                              <DropdownMenuItem onClick={() => setEditorImageId(activeDesignable.id)}>
                                <Wand2 className="w-4 h-4 mr-2 text-blue-600" />
                                Design the selected photo
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                            </>
                          )}
                          <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">Start from blank</div>
                          <DropdownMenuItem onClick={() => setBlankDesignSize('square')}>Square post · 1:1</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setBlankDesignSize('portrait')}>Portrait post · 4:5</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setBlankDesignSize('story')}>Story / Reel cover · 9:16</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setBlankDesignSize('landscape')}>Landscape · 1.91:1</DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem asChild>
                            <Link href={`/dashboard/client/${clientId}#brand-kit`}>Manage Brand Kit</Link>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                      {/* Pick from Media Gallery */}
                      <button
                        type="button"
                        onClick={() => setGalleryPickerOpen(true)}
                        className="flex items-center justify-center gap-1.5 w-full py-1.5 text-xs font-medium text-blue-600 border border-blue-200 rounded-lg hover:bg-blue-50 transition-colors"
                      >
                        <Images className="w-3.5 h-3.5" />
                        Pick from Gallery
                      </button>
                    </div>

                    {/* Design Studio on a blank canvas */}
                    {blankDesignSize && (
                      <ImageEditor
                        key={`blank-${blankDesignSize}`}
                        blankSize={blankDesignSize}
                        otherImages={uploadedImages
                          .filter(img => designableImage(img))
                          .map(img => img.blobUrl || img.preview)}
                        brandLogoUrl={client?.logo_url}
                        brandName={client?.name}
                        clientId={clientId}
                        onCancel={() => setBlankDesignSize(null)}
                        onSave={async (file, design) => {
                          setBlankDesignSize(null)
                          await addImage(file, { design })
                        }}
                      />
                    )}

                    {/* Design Studio on an uploaded photo */}
                    {editorImage && (
                      <ImageEditor
                        key={editorImage.id}
                        imageUrl={editorImage.blobUrl || editorImage.preview}
                        file={editorImage.file}
                        design={editorImage.design}
                        otherImages={uploadedImages
                          .filter(img => img.id !== editorImage.id && img.mediaType !== 'video' && !img.uploadFailed)
                          .map(img => img.blobUrl || img.preview)}
                        brandLogoUrl={client?.logo_url}
                        brandName={client?.name}
                        clientId={clientId}
                        onCancel={() => setEditorImageId(null)}
                        onSave={async (file, design) => {
                          setEditorImageId(null)
                          await replaceImage(editorImage.id, file, design)
                        }}
                      />
                    )}

                    {/* Gallery Picker Dialog */}
                    <PhotoSwapDialog
                      open={galleryPickerOpen}
                      onOpenChange={setGalleryPickerOpen}
                      clientId={clientId}
                      currentMediaGalleryId={null}
                      onPhotoSelected={handleGalleryPhotoSelected}
                    />

                    {/* Uploaded Media Thumbnails - To the right of upload box */}
                    <div className="flex gap-3 flex-wrap items-start min-w-0">
                      {/* Until there's media, introduce the Design Studio here */}
                      {uploadedImages.length === 0 && (
                        <div className="w-full rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50 via-white to-cyan-50 p-4">
                          <div className="flex items-start gap-3">
                            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-cyan-500 text-white">
                              <Wand2 className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-gray-800">Design Studio is built in</p>
                              <p className="mt-0.5 text-xs leading-relaxed text-gray-600">
                                Upload a photo, then click <span className="font-semibold text-blue-700">Design</span> to add text, logos and
                                brand colours — or start a graphic from a blank canvas. No more jumping out to another design tool.
                              </p>
                              <div className="mt-2.5 flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() => setBlankDesignSize('square')}
                                  className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-blue-600 to-cyan-500 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:opacity-90"
                                >
                                  <Wand2 className="h-3.5 w-3.5" /> Start a design
                                </button>
                                <Link
                                  href={`/dashboard/client/${clientId}#brand-kit`}
                                  className="inline-flex items-center rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                >
                                  Set up {client?.name ? `${client.name}'s` : 'the'} Brand Kit
                                </Link>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                      {uploadedImages.map((media) => {
                        // Only show spinner while actively uploading — not if upload failed
                        const isUploading = !media.blobUrl && !media.uploadFailed && (media.preview?.startsWith('blob:') || media.preview?.startsWith('data:'))
                        const hasUploadError = !!media.uploadFailed

                        return (
                          <div
                            key={media.id}
                            className={`relative w-24 h-24 border-2 rounded-xl overflow-hidden shadow-xs cursor-pointer transition-all flex-shrink-0 ${
                              hasUploadError
                                ? 'border-red-400 bg-red-50'
                                : activeImageId === media.id
                                  ? 'border-blue-500 bg-blue-50'
                                  : 'border-gray-200 hover:border-gray-300'
                            } ${isUploading ? 'opacity-70' : ''}`}
                            onClick={() => setActiveImageId(media.id)}
                          >
                            {/* Upload Progress Indicator */}
                            {isUploading && (
                              <div className="absolute inset-0 flex items-center justify-center bg-black/40 rounded-md z-20">
                                <div className="flex flex-col items-center">
                                  <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                                  <span className="text-white text-xs mt-1">Uploading...</span>
                                </div>
                              </div>
                            )}

                            {/* Upload Error Indicator */}
                            {hasUploadError && (
                              <div className="absolute inset-0 flex items-center justify-center bg-red-500/80 rounded-md z-20">
                                <div className="flex flex-col items-center px-1 text-center">
                                  <AlertCircle className="w-5 h-5 text-white mb-1" />
                                  <span className="text-white text-xs leading-tight">Upload failed</span>
                                </div>
                              </div>
                            )}
                            
                            {/* Media Type Indicator */}
                            <div className="absolute top-1 left-1 z-10 bg-black/60 rounded-full p-1 flex items-center justify-center">
                              {media.mediaType === 'video' ? (
                                <>
                                  <VideoIcon className="w-3 h-3 text-white" />
                                  <span className="sr-only">Video</span>
                                </>
                              ) : (
                                <>
                                  <ImageIcon className="w-3 h-3 text-white" />
                                  <span className="sr-only">Image</span>
                                </>
                              )}
                            </div>

                            {/* Media Preview - Show thumbnail for videos, image for images */}
                            <img
                              src={media.mediaType === 'video' ? (media.videoThumbnail || media.preview) : media.preview}
                              alt={media.mediaType === 'video' ? "Video thumbnail" : "Uploaded content"}
                              className="w-full h-full object-cover rounded-md"
                            />
                            
                            {/* Play icon overlay for videos */}
                            {media.mediaType === 'video' && (
                              <div className="absolute inset-0 flex items-center justify-center bg-black/20 rounded-md">
                                <div className="bg-white/90 rounded-full p-2">
                                  <svg className="w-4 h-4 text-gray-800" fill="currentColor" viewBox="0 0 24 24">
                                    <path d="M8 5v14l11-7z"/>
                                  </svg>
                                </div>
                              </div>
                            )}

                            {/* Edit (Canva-style editor) — images only, once they've loaded */}
                            {media.mediaType !== 'video' && !isUploading && !hasUploadError && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setActiveImageId(media.id)
                                  setEditorImageId(media.id)
                                }}
                                className="absolute inset-x-0 bottom-0 z-10 flex items-center justify-center gap-1 rounded-b-md bg-gradient-to-r from-blue-600/95 to-cyan-500/95 py-1 text-[11px] font-semibold text-white hover:from-orange-600 hover:to-blue-600"
                                title="Open in Design Studio — add text, logos, brand colours, filters"
                              >
                                <Wand2 className="w-3 h-3" />
                                Design
                              </button>
                            )}

                            {/* Remove button */}
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                removeImage(media.id)
                              }}
                              className="absolute top-1 right-1 bg-white/90 hover:bg-red-50 text-red-600 rounded-full p-1 shadow-sm ring-1 ring-black/5 backdrop-blur-sm transition-colors z-10"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        )
                      })}
                      {/* Never blocks the upload: the Instagram copy is compressed when it's scheduled */}
                      <InstagramVideoSizeNotice
                        className="w-full"
                        media={uploadedImages.map((m) => ({ size: m.file?.size, mediaType: m.mediaType, type: m.file?.type }))}
                      />
                    </div>

                    {/* Dropdowns on Right - Fixed position */}
                    <div className="flex flex-col gap-4 w-full lg:w-[320px] lg:flex-shrink-0 min-w-0">
                      {/* Copy Type (moved to top) */}
                      <div className="flex items-center gap-4">
                        <h4 className="text-[13px] font-medium text-gray-600 whitespace-nowrap w-32 flex-shrink-0 text-right">Copy Type</h4>
                        <div className="flex-1 min-w-0">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="outline" size="sm" className="h-9 w-full rounded-lg px-3 justify-between">
                                <span className="text-[13px] font-medium text-left flex-1 min-w-0 whitespace-nowrap">
                                  {copyType === 'social-media' ? 'Social Media' : 'Email Marketing'}
                                </span>
                                <ChevronDown className="w-4 h-4 ml-2 flex-shrink-0" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem 
                                onClick={() => setCopyType('social-media')}
                                className={copyType === 'social-media' ? 'bg-accent' : ''}
                              >
                                <span className="text-[13px] font-medium">Social Media</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem 
                                onClick={() => setCopyType('email-marketing')}
                                className={copyType === 'email-marketing' ? 'bg-accent' : ''}
                              >
                                <span className="text-[13px] font-medium">Email Marketing</span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </div>

                      {/* Content Focus */}
                      <div className="flex items-center gap-4">
                        <h4 className="text-[13px] font-medium text-gray-600 whitespace-nowrap w-32 flex-shrink-0 text-right">Content Focus</h4>
                        <div className="flex-1 min-w-0">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="outline" size="sm" className="h-9 w-full rounded-lg px-3 justify-between">
                                <span className="text-[13px] font-medium text-left flex-1 min-w-0 whitespace-nowrap">{getContentFocusDisplayText(contentFocus)}</span>
                                <ChevronDown className="w-4 h-4 ml-2 flex-shrink-0" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem 
                                onClick={() => setContentFocus('main-focus')}
                                className={contentFocus === 'main-focus' ? 'bg-accent' : ''}
                              >
                                <span className="text-[13px] font-medium">Main focus</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem 
                                onClick={() => setContentFocus('supporting')}
                                className={contentFocus === 'supporting' ? 'bg-accent' : ''}
                              >
                                <span className="text-[13px] font-medium">Supporting</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem 
                                onClick={() => setContentFocus('background')}
                                className={contentFocus === 'background' ? 'bg-accent' : ''}
                              >
                                <span className="text-[13px] font-medium">Background</span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </div>

                      {/* Copy Tone */}
                      <div className="flex items-center gap-4">
                        <h4 className="text-[13px] font-medium text-gray-600 whitespace-nowrap w-32 flex-shrink-0 text-right">Copy Tone</h4>
                        <div className="flex-1 min-w-0">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="outline" size="sm" className="h-9 w-full rounded-lg px-3 justify-between">
                                <span className="text-[13px] font-medium text-left flex-1 min-w-0 whitespace-nowrap">{getCopyToneDisplayText(copyTone)}</span>
                                <ChevronDown className="w-4 h-4 ml-2 flex-shrink-0" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem 
                                onClick={() => setCopyTone('promotional')}
                                className={copyTone === 'promotional' ? 'bg-accent' : ''}
                              >
                                <span className="text-[13px] font-medium">Promotional</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem 
                                onClick={() => setCopyTone('educational')}
                                className={copyTone === 'educational' ? 'bg-accent' : ''}
                              >
                                <span className="text-[13px] font-medium">Educational</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem 
                                onClick={() => setCopyTone('personal')}
                                className={copyTone === 'personal' ? 'bg-accent' : ''}
                              >
                                <span className="text-[13px] font-medium">Personal</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem 
                                onClick={() => setCopyTone('testimonial')}
                                className={copyTone === 'testimonial' ? 'bg-accent' : ''}
                              >
                                <span className="text-[13px] font-medium">Testimonial</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem 
                                onClick={() => setCopyTone('engagement')}
                                className={copyTone === 'engagement' ? 'bg-accent' : ''}
                              >
                                <span className="text-[13px] font-medium">Engagement</span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </div>
                    </div>
                  </div>

                  </div>

                  {/* Upload media message - left aligned above border line */}
                  {!activeImage && (
                    <p className={`text-xs text-gray-500 mb-1 -mt-4 transition-transform duration-300 ${bounceHelperText ? 'animate-bounce' : ''}`}>
                      Upload media — or, for a text-only post, paste an article link in Post Notes
                    </p>
                  )}

                  {/* ── Caption Mode Toggle ── */}
                  <div ref={inputGlide.anchorRef} className="flex items-center justify-between border-t border-gray-100 pt-4 pb-1">
                    <span className="text-[11px] font-medium text-gray-400 uppercase tracking-[0.06em]">Caption Mode</span>
                    <div className="flex items-center rounded-full border border-gray-200/80 bg-white p-1 gap-0.5 shadow-xs">
                      <button
                        onClick={() => { setCustomMode(false); setChatMode(false) }}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all duration-200 ${
                          !chatMode && !customMode
                            ? 'bg-white text-gray-900 shadow-sm'
                            : 'text-gray-500 hover:text-gray-700'
                        }`}
                      >
                        Standard
                      </button>
                      <button
                        onClick={() => { setCustomMode(false); setChatMode(true) }}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all duration-200 ${
                          chatMode && !customMode
                            ? 'bg-gradient-ai text-white shadow-sm'
                            : 'text-gray-500 hover:text-gray-700'
                        }`}
                      >
                        ✦ Chat
                      </button>
                      <button
                        onClick={handleEnterCustomMode}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all duration-200 ${
                          customMode
                            ? 'bg-white text-gray-900 shadow-sm'
                            : 'text-gray-500 hover:text-gray-700'
                        }`}
                      >
                        Custom
                      </button>
                    </div>
                  </div>

                  {/* ── Custom Mode: write your own caption ── */}
                  {customMode && (
                    <div className="pt-3">
                      <CaptionTextarea clientId={clientId}
                        value={customModeCaption?.text ?? ''}
                        onChange={(e) => handleCustomModeCaptionChange(e.target.value)}
                        placeholder={`Write your own ${copyType === 'social-media' ? 'caption' : 'email copy'}...`}
                        className="min-h-[220px] resize-y border-2 border-gray-300 bg-white focus:outline-none focus:ring-0 focus:border-blue-500 focus:shadow-lg p-4 text-sm text-gray-800 leading-relaxed rounded-2xl w-full"
                        autoFocus
                      />
                      <div className="flex items-center justify-between mt-2 px-1">
                        <p className="text-xs text-gray-400">No AI — this caption is used exactly as written</p>
                        <p className="text-xs text-gray-400">{(customModeCaption?.text ?? '').length} characters</p>
                      </div>
                      {copyType === 'social-media' && (
                        <div className="mt-3">
                          <CaptionToolsPanel
                            caption={customModeCaption?.text ?? ''}
                            onInsert={handleCustomModeCaptionChange}
                            clientId={clientId}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* ── Notes input + generate button (Standard mode, and Chat mode before the first generation) ── */}
                  {!customMode && (!chatMode || chatMessages.length === 0) && (
                    <>
                      <div className={chatMode ? 'pt-3' : 'border-t border-gray-200 pt-6'}>
                        {/* Video Notice */}
                        {isVideoSelected && (
                          <div className="mb-3 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                            <div className="flex items-start gap-2">
                              <VideoIcon className="w-4 h-4 text-blue-600 mt-0.5 flex-shrink-0" />
                              <div className="text-xs text-blue-800">
                                <p className="font-medium mb-1">Video Selected</p>
                                <p>AI will generate captions based on your <strong>Post Notes only</strong>. Video visual analysis is not available. Please ensure your Post Notes describe the video content.</p>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Warning if video but no notes */}
                        {isVideoSelected && !postNotes.trim() && (
                          <div className="mb-3 p-3 bg-amber-50 border border-amber-200 rounded-lg">
                            <div className="flex items-start gap-2">
                              <AlertCircle className="w-4 h-4 text-amber-600 mt-0.5 flex-shrink-0" />
                              <div className="text-xs text-amber-800">
                                <p className="font-medium">Post Notes Required</p>
                                <p>Add Post Notes below to describe your video before generating captions.</p>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Unified input container */}
                        <GeneratePromptBox
                          boxRef={inputGlide.fromRef}
                          value={postNotes}
                          onChange={setPostNotes}
                          onGenerate={handleGenerateText}
                          disabled={isGeneratingText || ((!activeImage || isVideoSelected) && !postNotes.trim())}
                          generating={isGeneratingText}
                          title={`Generate ${copyType === 'social-media' ? 'Social Media' : 'Email Marketing'} Copy`}
                        />

                        {/* Helper text */}
                        <div className="mt-2">
                          <p className="text-xs text-gray-500 text-center">
                            {!activeImage
                              ? 'No media? Paste an article link or add notes — copy is written from them'
                              : chatMode
                                ? 'Notes are optional — generate captions, then refine them in chat'
                                : 'AI will analyze your image and Post Notes to generate captions'}
                          </p>
                          {isVideoSelected && postNotes.trim() && (
                            <p className="text-xs text-gray-500 text-center">
                              Captions will be generated from your Post Notes
                            </p>
                          )}
                        </div>
                      </div>

                      {/* OR divider */}
                      {!chatMode && (
                        <div className="flex items-center my-6">
                          <div className="flex-1 border-t border-gray-300"></div>
                          <span className="px-4 text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-400">or</span>
                          <div className="flex-1 border-t border-gray-300"></div>
                        </div>
                      )}
                    </>
                  )}

                  {/* ── Chat Mode: scrollable conversation window (after the first generation) ── */}
                  {showChatWindow && (
                    <div className="pt-3">
                      {/* Messages window */}
                      <div
                        ref={chatContainerRef}
                        className="h-[440px] overflow-y-auto rounded-2xl bg-gray-50 border border-gray-200 p-4 space-y-5"
                      >
                        {/* Message list */}
                        {chatMessages.map((msg, msgIdx) => (
                          <div key={msg.id} className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                            {/* AI avatar */}
                            {msg.role === 'assistant' && (
                              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-sky-400 flex items-center justify-center flex-shrink-0 mt-0.5 shadow-sm">
                                <Brain className="w-4 h-4 text-white" />
                              </div>
                            )}

                            <div className={`max-w-[87%] ${msg.role === 'user' ? '' : 'flex-1'}`}>
                              {/* User bubble */}
                              {msg.role === 'user' && (
                                <div className="bg-blue-600 text-white rounded-2xl rounded-tr-sm px-4 py-2.5 text-sm leading-relaxed shadow-sm">
                                  {msg.content}
                                </div>
                              )}

                              {/* AI thinking */}
                              {msg.role === 'assistant' && msg.isLoading && (
                                <div className="bg-white border border-gray-200 rounded-2xl rounded-tl-sm px-4 py-3 shadow-sm inline-flex">
                                  <ThinkingIndicator />
                                </div>
                              )}

                              {/* AI captions */}
                              {msg.role === 'assistant' && !msg.isLoading && msg.captions && msg.captions.length > 0 && (
                                <div className="space-y-2">
                                  <p className="text-xs text-gray-400 font-medium px-0.5 mb-1">
                                    {msgIdx === 0 ? 'Here are your captions — click one to select & edit:' : 'Updated captions:'}
                                  </p>
                                  {msg.captions.map((caption) => (
                                    <ChatCaptionOption
                                      key={caption.id}
                                      text={caption.text}
                                      selected={selectedCaptions.includes(caption.id)}
                                      onSelect={() => selectChatCaption(caption)}
                                      onChange={(text) => updateChatCaption(caption.id, text)}
                                    />
                                  ))}
                                  {msg.suggestedRule && <SuggestedRuleChip clientId={clientId} rule={msg.suggestedRule} />}
                                </div>
                              )}

                              {/* AI error message */}
                              {msg.role === 'assistant' && !msg.isLoading && !msg.captions && msg.content && (
                                <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-600 leading-relaxed">
                                  {msg.content}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Chat input */}
                      <div className="mt-3">
                        <ChatRefineInput
                          boxRef={inputGlide.toRef}
                          hintRef={inputGlide.hintRef}
                          value={chatInput}
                          onChange={setChatInput}
                          onSend={() => sendChatMessage(getAccessToken() || undefined)}
                          sendDisabled={!chatInput.trim() || chatLoading || (!activeImage && !postNotes.trim())}
                          loading={chatLoading}
                        />
                      </div>
                    </div>
                  )}
                  </div>

                  {/* ── Standard Mode: caption cards ── */}
                  {!chatMode && !customMode && (
                    <div>
                      {/* Caption boxes */}
                      <div className="w-full flex justify-center">
                        {(() => {
                          const standardCaptions = captions.filter(cap => cap.id !== CUSTOM_MODE_CAPTION_ID)
                          const firstCaption = standardCaptions.length > 0 ? standardCaptions[0] : { id: 'custom-caption-1', text: '' }
                          const displayCaptions = standardCaptions.length > 0 ? standardCaptions.slice(0, 3) : [firstCaption]
                          const isEmptyBox = standardCaptions.length === 0
                          const isSingleCaption = displayCaptions.length === 1

                          return (
                            <div className={`grid gap-3 w-full ${isSingleCaption ? 'grid-cols-1 max-w-md' : 'grid-cols-1 md:grid-cols-3 max-w-5xl'}`}>
                              {displayCaptions.map((caption, index) => {
                                const isFirstEmpty = isEmptyBox && index === 0

                                return (
                                  <div
                                    key={caption.id}
                                    className={`border rounded-xl p-3 shadow-xs transition-all duration-200 ${
                                      selectedCaptions.includes(caption.id)
                                        ? 'border-blue-400 bg-blue-50/70 ring-[3px] ring-blue-500/10'
                                        : 'border-gray-200/90 bg-white hover:border-gray-300 hover:shadow-card'
                                    }`}
                                  >
                                    {isFirstEmpty || caption.id === 'custom-caption-1' ? (
                                      <div className="flex flex-col items-center justify-center py-8">
                                        <CaptionTextarea clientId={clientId}
                                          value={caption.text}
                                          onChange={(e) => {
                                            const newText = e.target.value
                                            if (isFirstEmpty) {
                                              const newCaption = { id: 'custom-caption-1', text: newText }
                                              setCaptions([...captions, newCaption])
                                              if (newText.trim()) selectCaption('custom-caption-1')
                                            } else {
                                              updateCaption(caption.id, newText)
                                              if (newText.trim() && !selectedCaptions.includes(caption.id)) selectCaption(caption.id)
                                            }
                                          }}
                                          placeholder="Type your own caption..."
                                          className="min-h-[60px] resize-none border-2 border-blue-500 bg-white focus:outline-none focus:ring-0 focus:shadow-lg focus:border-blue-500 p-2 text-sm text-gray-700 rounded-md break-words w-full"
                                          onClick={(e) => e.stopPropagation()}
                                        />
                                        <div className="flex items-center justify-center mt-4">
                                          <Button
                                            size="sm"
                                            variant={selectedCaptions.includes(caption.id) ? 'default' : 'outline'}
                                            onClick={(e) => { e.stopPropagation(); selectCaption(caption.id) }}
                                            disabled={!caption.text.trim() || isFirstEmpty}
                                            className={`text-xs ${selectedCaptions.includes(caption.id) ? 'bg-blue-600 hover:bg-blue-700 text-white' : 'border-blue-300 text-blue-700 hover:bg-blue-50'}`}
                                          >
                                            {selectedCaptions.includes(caption.id) ? (<><Check className="w-3 h-3 mr-1" />Selected</>) : 'Select'}
                                          </Button>
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="space-y-2">
                                        <CaptionTextarea clientId={clientId}
                                          value={caption.text}
                                          onChange={(e) => {
                                            const newText = e.target.value
                                            updateCaption(caption.id, newText)
                                            if (newText.trim() && !selectedCaptions.includes(caption.id)) selectCaption(caption.id)
                                          }}
                                          placeholder={`Type your ${copyType === 'social-media' ? 'caption' : 'email copy'} here...`}
                                          className="min-h-[60px] resize-none border-2 border-blue-500 bg-white focus:outline-none focus:ring-0 focus:shadow-lg focus:border-blue-500 p-2 text-sm text-gray-700 rounded-md break-words w-full"
                                          onClick={(e) => e.stopPropagation()}
                                        />
                                        <div className="flex items-center justify-between">
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={(e) => { e.stopPropagation(); handleRemixCaption(caption.id) }}
                                            disabled={remixingCaption === caption.id || !caption.text.trim()}
                                            className="text-xs"
                                          >
                                            <RefreshCw className={`w-3 h-3 mr-1 ${remixingCaption === caption.id ? 'animate-spin' : ''}`} />
                                            {remixingCaption === caption.id ? 'Remixing...' : 'Remix'}
                                          </Button>
                                          <Button
                                            size="sm"
                                            variant={selectedCaptions.includes(caption.id) ? 'default' : 'outline'}
                                            onClick={(e) => { e.stopPropagation(); selectCaption(caption.id) }}
                                            disabled={!caption.text.trim()}
                                            className={`text-xs ${selectedCaptions.includes(caption.id) ? 'bg-blue-600 hover:bg-blue-700 text-white' : 'border-blue-300 text-blue-700 hover:bg-blue-50'}`}
                                          >
                                            {selectedCaptions.includes(caption.id) ? (<><Check className="w-3 h-3 mr-1" />Selected</>) : 'Select'}
                                          </Button>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                )
                              })}
                            </div>
                          )
                        })()}
                      </div>
                    </div>
                  )}
                </CardContent>
                {agentOpened && !isEditing && (
                  <CardContent className={agentMode ? 'flex-1' : 'hidden'}>
                    <ContentAgentPanel
                      clientId={clientId}
                      compact
                      active={agentMode}
                      onEditDraft={loadDraftIntoEditor}
                    />
                  </CardContent>
                )}
              </Card>
            </div>

            {/* Right Column: 1/3 width - Social Preview */}
            <div className="col-span-1 flex h-full min-w-0">
              <SocialPreviewColumn
                clientId={clientId}
                clientName={client?.name}
                clientLogo={client?.logo_url}
                handleSendToScheduler={sendToScheduler}
                isSendingToScheduler={isSendingToScheduler || updatingPost}
                isEditing={isEditing}
                updatingPost={updatingPost}
                onCustomCaptionChange={handleCustomCaptionChange}
                projects={projects}
                selectedProjectId={selectedProjectId}
                setSelectedProjectId={setSelectedProjectId}
                showNewProjectForm={showNewProjectForm}
                setShowNewProjectForm={setShowNewProjectForm}
                getSelectedCaption={getSelectedCaption}
                customCaptionFromPreview={customCaptionFromPreview}
                onOpenScheduleModal={() => setIsScheduleModalOpen(true)}
                onEditActiveImage={activeDesignable ? () => setEditorImageId(activeDesignable.id) : undefined}
              />
            </div>

            {/* Schedule Post Modal */}
            <SchedulePostModal
              isOpen={isScheduleModalOpen}
              onClose={() => setIsScheduleModalOpen(false)}
              onSchedule={handleScheduleFromModal}
              availablePlatforms={availablePlatforms}
              isScheduling={isScheduling}
            />
          </div>
        </div>
      </div>

      {/* Create New Project Modal */}
      {!isEditing && (
        <Dialog open={showNewProjectForm} onOpenChange={setShowNewProjectForm}>
          <DialogContent className="bg-white/90">
            <DialogHeader>
              <DialogTitle>Create New Project</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Project Name *
                </label>
                <Input
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder="Enter project name..."
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Description
                </label>
                <Textarea
                  value={newProjectDescription}
                  onChange={(e) => setNewProjectDescription(e.target.value)}
                  placeholder="Enter project description..."
                  rows={3}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setShowNewProjectForm(false)
                  setNewProjectName("")
                  setNewProjectDescription("")
                }}
              >
                Cancel
              </Button>
              <Button 
                onClick={handleCreateProject}
                disabled={creatingProject}
                className="bg-blue-600 hover:bg-blue-700"
              >
                {creatingProject ? 'Creating...' : 'Create Project'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Insufficient Credits Dialog for Refresh Ideas */}
      <Dialog open={showCreditDialog} onOpenChange={setShowCreditDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-orange-500" />
              Out of Credits
            </DialogTitle>
            <DialogDescription>
              {creditDialogMessage || 'Insufficient AI credits. Please upgrade your plan or wait until next month.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => {
                setShowCreditDialog(false)
                window.location.href = '/pricing'
              }}
              className="bg-blue-600 hover:bg-blue-700 text-white"
            >
              Upgrade Plan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* AI Caption Rules Settings Modal */}
      <Dialog open={showSettingsModal} onOpenChange={setShowSettingsModal}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto bg-white">
          <DialogHeader>
            <DialogTitle>AI Caption Rules</DialogTitle>
            <DialogDescription>
              Choose which brand voice sources the AI follows when writing copy for this client. Changes apply across the entire dashboard.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6">
            {rulesError && (
              <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {rulesError}
              </div>
            )}
            {rulesSuccess && (
              <div className="rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-700">
                {rulesSuccess}
              </div>
            )}

            {rulesLoading ? (
              <div className="flex items-center justify-center py-10">
                <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
              </div>
            ) : (
              <>
                {/* Brand Tone of Voice guide */}
                <div className={`rounded-lg border p-4 ${rulesForm.useBrandTov ? 'border-blue-300' : 'border-gray-200 opacity-60'}`}>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <label className="text-sm font-medium text-gray-700">
                      📘 Brand Tone of Voice
                    </label>
                    <SourceToggle
                      checked={rulesForm.useBrandTov}
                      onChange={(checked) => updateRulesField('useBrandTov', checked)}
                    />
                  </div>
                  <p className="mb-3 text-xs text-blue-600">
                    Upload the brand&apos;s TOV guide (PDF, Word, text or markdown). AI transcribes it to markdown and treats it as the copy rules for every caption.
                  </p>
                  <div className="mb-3 flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => document.getElementById('tov-upload')?.click()}
                      disabled={transcribingTov}
                    >
                      {transcribingTov ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Transcribing...
                        </>
                      ) : (
                        <>
                          <Upload className="mr-2 h-4 w-4" />
                          {rulesForm.brandTov ? 'Replace TOV Document' : 'Upload TOV Document'}
                        </>
                      )}
                    </Button>
                    <input
                      id="tov-upload"
                      type="file"
                      accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown"
                      onChange={handleTovUpload}
                      className="hidden"
                    />
                    {tovMeta.filename && (
                      <span className="flex items-center gap-1 text-xs text-gray-500">
                        <FileText className="h-3 w-3" />
                        {tovMeta.filename}
                        {tovMeta.updatedAt && ` · updated ${new Date(tovMeta.updatedAt).toLocaleDateString()}`}
                      </span>
                    )}
                  </div>
                  <Textarea
                    value={rulesForm.brandTov}
                    onChange={(e) => updateRulesField('brandTov', e.target.value)}
                    placeholder="Upload a TOV document above, or write/paste the brand's tone of voice rules here in markdown."
                    rows={10}
                    className="font-mono text-xs border-blue-300 focus-visible:border-blue-500 focus-visible:ring-blue-500"
                  />
                </div>

                <div className={`rounded-lg border p-4 ${rulesForm.useCaptionRules ? 'border-gray-200' : 'border-gray-200 opacity-60'}`}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-gray-700">Do&apos;s &amp; Don&apos;ts</span>
                  <SourceToggle
                    checked={rulesForm.useCaptionRules}
                    onChange={(checked) => updateRulesField('useCaptionRules', checked)}
                  />
                </div>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="mb-2 block text-sm font-medium text-gray-700">
                      ✅ Do&apos;s
                    </label>
                    <Textarea
                      value={rulesForm.captionDos}
                      onChange={(e) => updateRulesField('captionDos', e.target.value)}
                      placeholder="Always include the main offer, Mention the location, Use emojis that match our tone..."
                      rows={5}
                      className="border-green-300 focus-visible:border-green-500 focus-visible:ring-green-500"
                    />
                    <p className="mt-1 text-xs text-green-600">
                      Tell the AI what must always be included in captions.
                    </p>
                  </div>
                  <div>
                    <label className="mb-2 block text-sm font-medium text-gray-700">
                      ❌ Don&apos;ts
                    </label>
                    <Textarea
                      value={rulesForm.captionDonts}
                      onChange={(e) => updateRulesField('captionDonts', e.target.value)}
                      placeholder="Don&apos;t mention competitors, Avoid slang, Never promise discounts unless provided..."
                      rows={5}
                      className="border-red-300 focus-visible:border-red-500 focus-visible:ring-red-500"
                    />
                    <p className="mt-1 text-xs text-red-600">
                      List anything the AI must avoid or exclude.
                    </p>
                  </div>
                </div>
                </div>

                <div className={`rounded-lg border p-4 ${rulesForm.useVoiceExamples ? 'border-gray-200' : 'border-gray-200 opacity-60'}`}>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <label className="text-sm font-medium text-gray-700">
                      🎤 Brand Voice Examples
                    </label>
                    <SourceToggle
                      checked={rulesForm.useVoiceExamples}
                      onChange={(checked) => updateRulesField('useVoiceExamples', checked)}
                    />
                  </div>
                  <Textarea
                    value={rulesForm.brandVoiceExamples}
                    onChange={(e) => updateRulesField('brandVoiceExamples', e.target.value)}
                    placeholder="Paste 5-10 of your strongest captions, social posts, or marketing copy so AI can imitate the exact tone."
                    rows={6}
                    className="border-blue-300 focus-visible:border-blue-500 focus-visible:ring-blue-500"
                  />
                  <p className="mt-2 text-xs text-blue-600">
                    Provide high-quality examples that show vocabulary, sentence structure, and personality. The AI mirrors this voice.
                  </p>
                </div>
              </>
            )}

            <CaptionPlaybook clientId={clientId} />
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowSettingsModal(false)}
              disabled={savingRules}
            >
              Cancel
            </Button>
            <Button
              onClick={handleSaveCaptionRules}
              disabled={savingRules || rulesLoading || !hasRuleChanges}
              className="bg-blue-600 text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-200"
            >
              {savingRules ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                'Save Changes'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// On/off switch for whether the AI uses a brand voice source
function SourceToggle({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-xs text-gray-600">
      <Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      Use in AI copy
    </label>
  )
}
