import {
  LoadingOutlined,
  RobotOutlined,
  SendOutlined,
  UserOutlined,
} from '@ant-design/icons'
import {
  App as AntdApp,
  Avatar,
  Button,
  Card,
  ConfigProvider,
  Flex,
  Form,
  Input,
  Layout,
  List,
  Space,
  Typography,
} from 'antd'
import type { InputRef } from 'antd'
import 'antd/dist/reset.css'
import { StrictMode, useEffect, useRef, useState } from 'react'
import ReactDOM from 'react-dom/client'

type MessageRole = 'user' | 'assistant'
type MessageStatus = 'done' | 'streaming' | 'error'

type ChatMessage = {
  id: number
  role: MessageRole
  text: string
  status: MessageStatus
}

const { Content } = Layout
const { Paragraph, Text, Title } = Typography
const initialPrompt = '春风又绿江南岸'

const ChatApp = () => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 1,
      role: 'assistant',
      text: '这里的 API 不会一次性返回整句，而是每隔 280ms 推一个字。你可以输入任意中文或英文试试。',
      status: 'done',
    },
  ])
  const [inputValue, setInputValue] = useState(initialPrompt)
  const [busy, setBusy] = useState(false)
  const nextMessageIdRef = useRef(2)
  const activeRequestRef = useRef<AbortController | null>(null)
  const threadRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<InputRef>(null)

  useEffect(() => {
    threadRef.current?.scrollTo({
      top: threadRef.current.scrollHeight,
      behavior: 'smooth',
    })
  }, [messages])

  useEffect(() => {
    const handleBeforeUnload = () => {
      activeRequestRef.current?.abort()
    }

    window.addEventListener('beforeunload', handleBeforeUnload)

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      activeRequestRef.current?.abort()
    }
  }, [])

  const updateMessage = (messageId: number, updater: (message: ChatMessage) => ChatMessage) => {
    setMessages((currentMessages) =>
      currentMessages.map((message) =>
        message.id === messageId ? updater(message) : message,
      ),
    )
  }

  const consumeStream = async (message: string) => {
    const userMessageId = nextMessageIdRef.current++
    const assistantMessageId = nextMessageIdRef.current++

    setMessages((currentMessages) => [
      ...currentMessages,
      {
        id: userMessageId,
        role: 'user',
        text: message,
        status: 'done',
      },
      {
        id: assistantMessageId,
        role: 'assistant',
        text: '',
        status: 'streaming',
      },
    ])
    setBusy(true)

    const controller = new AbortController()
    const decoder = new TextDecoder()
    activeRequestRef.current = controller

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message }),
        signal: controller.signal,
      })

      if (!response.ok) {
        throw new Error(`Request failed with status ${response.status}.`)
      }

      if (!response.body) {
        throw new Error('The browser did not expose a response stream.')
      }

      const reader = response.body.getReader()

      while (true) {
        const { done, value } = await reader.read()

        if (done) {
          break
        }

        const chunk = decoder.decode(value, { stream: true })

        if (chunk.length > 0) {
          updateMessage(assistantMessageId, (assistantMessage) => ({
            ...assistantMessage,
            text: assistantMessage.text + chunk,
          }))
        }
      }

      const tail = decoder.decode()

      if (tail.length > 0) {
        updateMessage(assistantMessageId, (assistantMessage) => ({
          ...assistantMessage,
          text: assistantMessage.text + tail,
        }))
      }

      updateMessage(assistantMessageId, (assistantMessage) => ({
        ...assistantMessage,
        status: 'done',
      }))
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : 'The stream request failed unexpectedly.'

      updateMessage(assistantMessageId, (assistantMessage) => ({
        ...assistantMessage,
        status: 'error',
        text:
          assistantMessage.text.length > 0
            ? `${assistantMessage.text}\n\n[stream 中断：${reason}]`
            : `[stream 失败：${reason}]`,
      }))
    } finally {
      activeRequestRef.current = null
      setBusy(false)
      setInputValue('')
      inputRef.current?.focus()
    }
  }

  const handleSubmit = async () => {
    if (busy) {
      return
    }

    const message = inputValue.trim()

    if (!message) {
      return
    }

    await consumeStream(message)
  }

  return (
    <ConfigProvider
      theme={{
        token: {
          borderRadius: 10,
        },
      }}
    >
      <AntdApp>
        <Layout style={{ minHeight: '100vh', background: '#f5f5f5' }}>
          <Content style={{ padding: 24 }}>
            <Flex justify="center">
              <Card style={{ width: '100%', maxWidth: 960 }}>
                <Space direction="vertical" size={24} style={{ width: '100%' }}>
                  <Space direction="vertical" size={4} style={{ width: '100%' }}>
                    <Text type="secondary">Vite + Fastify + Stream</Text>
                    <Space direction="vertical" size={8} style={{ maxWidth: 720 }}>
                      <Title level={2} style={{ margin: 0 }}>
                        逐字返回的聊天 Demo
                      </Title>
                      <Paragraph type="secondary" style={{ marginBottom: 0 }}>
                        输入一句话，浏览器会向 <code>POST /api/chat</code> 发请求，Fastify
                        接口会把每个字按 stream 一段段吐回来。
                      </Paragraph>
                    </Space>
                  </Space>

                  <Card
                    size="small"
                    title="聊天窗口"
                    extra={<Text type="secondary">ReadableStream + fetch reader</Text>}
                    bodyStyle={{ padding: 0 }}
                  >
                    <div
                      ref={threadRef}
                      aria-live="polite"
                      aria-label="聊天记录"
                      style={{
                        maxHeight: 480,
                        overflow: 'auto',
                        padding: 24,
                      }}
                    >
                      <List
                        dataSource={messages}
                        split={false}
                        renderItem={(message) => (
                          <List.Item
                            style={{
                              padding: '0 0 12px',
                              border: 0,
                            }}
                          >
                            <Flex
                              vertical
                              align={message.role === 'user' ? 'flex-end' : 'flex-start'}
                              style={{ width: '100%' }}
                            >
                              <Card size="small" style={{ width: '100%', maxWidth: 680 }}>
                                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                                  <Space size={8}>
                                    <Avatar
                                      size="small"
                                      icon={
                                        message.role === 'user' ? (
                                          <UserOutlined />
                                        ) : (
                                          <RobotOutlined />
                                        )
                                      }
                                    />
                                    {message.role === 'assistant' ? (
                                      <Space size={6}>
                                        <Text strong>API</Text>
                                        {message.status === 'streaming' ? (
                                          <LoadingOutlined
                                            spin
                                            style={{ fontSize: 12, color: 'rgba(0, 0, 0, 0.45)' }}
                                          />
                                        ) : null}
                                      </Space>
                                    ) : (
                                      <Text strong>我</Text>
                                    )}
                                  </Space>
                                  <Paragraph
                                    style={{
                                      marginBottom: 0,
                                      whiteSpace: 'pre-wrap',
                                    }}
                                  >
                                    {message.text || (
                                      <Text type="secondary">正在等待第一个字...</Text>
                                    )}
                                  </Paragraph>
                                </Space>
                              </Card>
                            </Flex>
                          </List.Item>
                        )}
                      />
                    </div>
                  </Card>

                  <Card size="small" title="发送消息">
                    <Form layout="vertical" onFinish={handleSubmit}>
                      <Form.Item
                        label="输入要回声的文本"
                        style={{ marginBottom: 12 }}
                      >
                        <Input.TextArea
                          ref={inputRef}
                          value={inputValue}
                          maxLength={120}
                          autoSize={{ minRows: 2, maxRows: 6 }}
                          disabled={busy}
                          onChange={(event) => {
                            setInputValue(event.target.value)
                          }}
                          onPressEnter={(event) => {
                            if (!event.shiftKey) {
                              event.preventDefault()
                              void handleSubmit()
                            }
                          }}
                        />
                      </Form.Item>
                      <Flex align="center" justify="space-between" gap={12} wrap>
                        <Text type="secondary">Enter 发送，Shift + Enter 换行。</Text>
                        <Button
                          type="primary"
                          htmlType="submit"
                          icon={<SendOutlined />}
                          loading={busy}
                        >
                          {busy ? 'stream 中...' : '发送'}
                        </Button>
                      </Flex>
                    </Form>
                  </Card>
                </Space>
              </Card>
            </Flex>
          </Content>
        </Layout>
      </AntdApp>
    </ConfigProvider>
  )
}

const container = document.querySelector<HTMLDivElement>('#app')

if (!container) {
  throw new Error('The #app container is missing.')
}

ReactDOM.createRoot(container).render(
  <StrictMode>
    <ChatApp />
  </StrictMode>,
)
