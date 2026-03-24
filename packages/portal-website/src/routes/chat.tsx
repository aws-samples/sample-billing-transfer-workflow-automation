import { useState, useRef, useCallback, useEffect } from 'react';
import {
  ContentLayout,
  Header,
  Container,
  SpaceBetween,
  Button,
  Textarea,
  Box,
  Spinner,
  StatusIndicator,
} from '@cloudscape-design/components';
import { createFileRoute } from '@tanstack/react-router';
import { useBillingApiClient } from '../hooks/useBillingApiClient';

export const Route = createFileRoute('/chat')({
  component: ChatPage,
});

interface ChatMessage {
  role: 'user' | 'assistant' | 'error';
  content: string;
  timestamp: Date;
}

function ChatPage() {
  const client = useBillingApiClient();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [sessionId] = useState(() => crypto.randomUUID());
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(scrollToBottom, [messages, scrollToBottom]);

  const sendMessage = useCallback(async () => {
    const trimmed = input.trim();
    if (!trimmed || isLoading) return;

    const userMsg: ChatMessage = {
      role: 'user',
      content: trimmed,
      timestamp: new Date(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setIsLoading(true);

    try {
      const stream = await client.chat({
        message: trimmed,
        sessionId,
      });

      let fullText = '';
      for await (const chunk of stream) {
        if (chunk.chunkType === 'text' && chunk.content) {
          fullText += chunk.content;
        } else if (chunk.chunkType === 'error') {
          throw new Error(chunk.content);
        }
      }

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: fullText || 'No response received.',
          timestamp: new Date(),
        },
      ]);
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : 'An error occurred';
      setMessages((prev) => [
        ...prev,
        { role: 'error', content: errorMsg, timestamp: new Date() },
      ]);
    } finally {
      setIsLoading(false);
    }
  }, [input, isLoading, client, sessionId]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    },
    [sendMessage],
  );

  return (
    <ContentLayout
      header={
        <Header description="Ask questions about your AWS billing, costs, credits, and optimization opportunities">
          Billing Assistant
        </Header>
      }
    >
      <SpaceBetween size="l">
        <Container
          fitHeight
          header={<Header variant="h3">Conversation</Header>}
        >
          <div
            style={{
              minHeight: '400px',
              maxHeight: '60vh',
              overflowY: 'auto',
              padding: '8px 0',
            }}
          >
            {messages.length === 0 && (
              <Box textAlign="center" color="text-body-secondary" padding="xxl">
                <SpaceBetween size="s">
                  <Box variant="h3">Welcome to the Billing Assistant</Box>
                  <Box>Try asking:</Box>
                  <Box fontWeight="light">
                    &bull; &quot;Show me my cost breakdown for the last 3
                    months&quot;
                  </Box>
                  <Box fontWeight="light">
                    &bull; &quot;How does transfer billing work for partner
                    accounts?&quot;
                  </Box>
                  <Box fontWeight="light">
                    &bull; &quot;What savings plans would you recommend based on
                    my usage?&quot;
                  </Box>
                  <Box fontWeight="light">
                    &bull; &quot;Explain how partner credits are applied to my
                    bill&quot;
                  </Box>
                </SpaceBetween>
              </Box>
            )}

            <SpaceBetween size="m">
              {messages.map((msg, i) => (
                <div
                  key={i}
                  style={{
                    display: 'flex',
                    justifyContent:
                      msg.role === 'user' ? 'flex-end' : 'flex-start',
                  }}
                >
                  <div
                    style={{
                      maxWidth: '80%',
                      padding: '12px 16px',
                      borderRadius: '12px',
                      backgroundColor:
                        msg.role === 'user'
                          ? '#0972d3'
                          : msg.role === 'error'
                            ? '#d91515'
                            : '#f2f3f3',
                      color:
                        msg.role === 'user' || msg.role === 'error'
                          ? '#fff'
                          : '#000',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      fontSize: '14px',
                      lineHeight: '1.6',
                    }}
                  >
                    {msg.role !== 'user' && (
                      <Box
                        fontSize="body-s"
                        fontWeight="bold"
                        margin={{ bottom: 'xxs' }}
                        color={
                          msg.role === 'error'
                            ? 'inherit'
                            : 'text-body-secondary'
                        }
                      >
                        {msg.role === 'error' ? 'Error' : 'Assistant'}
                      </Box>
                    )}
                    {msg.content}
                  </div>
                </div>
              ))}

              {isLoading && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px',
                  }}
                >
                  <Spinner size="normal" />
                  <StatusIndicator type="loading">
                    Analyzing your request...
                  </StatusIndicator>
                </div>
              )}
            </SpaceBetween>

            <div ref={messagesEndRef} />
          </div>
        </Container>

        <Container>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end' }}>
            <div style={{ flex: 1 }}>
              <Textarea
                value={input}
                onChange={({ detail }) => setInput(detail.value)}
                onKeyDown={handleKeyDown as any}
                placeholder="Ask about your billing, costs, credits, or optimization..."
                rows={2}
                disabled={isLoading}
              />
            </div>
            <Button
              variant="primary"
              onClick={sendMessage}
              loading={isLoading}
              disabled={!input.trim()}
              iconName="send"
            >
              Send
            </Button>
          </div>
        </Container>
      </SpaceBetween>
    </ContentLayout>
  );
}
