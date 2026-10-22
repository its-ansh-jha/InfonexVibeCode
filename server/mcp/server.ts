import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { readFileFromSandbox, executeShellCommand } from '../lib/e2b';
import { storage } from '../storage';

const server = new Server(
  {
    name: 'vibe-code-mcp',
    version: '2.0.0',
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      // File Management Tools
      {
        name: 'list_project_files',
        description: 'List all files for a specific project',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: {
              type: 'string',
              description: 'The project ID to list files for',
            },
          },
          required: ['projectId'],
        },
      },
      {
        name: 'read_file_content',
        description: 'Read the content of a project file',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: {
              type: 'string',
              description: 'The project ID',
            },
            path: {
              type: 'string',
              description: 'The file path relative to project root',
            },
          },
          required: ['projectId', 'path'],
        },
      },
      {
        name: 'list_e2b_files',
        description: 'List all files in E2B sandbox for a specific project',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: {
              type: 'string',
              description: 'The project ID to list files for',
            },
            directory: {
              type: 'string',
              description: 'Directory to list (default: /home/user)',
              default: '/home/user',
            },
          },
          required: ['projectId'],
        },
      },
      {
        name: 'read_e2b_file',
        description: 'Read the content of a file from E2B sandbox',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: {
              type: 'string',
              description: 'The project ID',
            },
            filePath: {
              type: 'string',
              description: 'The file path to read',
            },
          },
          required: ['projectId', 'filePath'],
        },
      },
      // Code Execution Tools
      {
        name: 'execute_shell_command',
        description: 'Execute a shell command in the E2B sandbox',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: {
              type: 'string',
              description: 'The project ID',
            },
            command: {
              type: 'string',
              description: 'The shell command to execute',
            },
            cwd: {
              type: 'string',
              description: 'Working directory (default: /home/user)',
              default: '/home/user',
            },
          },
          required: ['projectId', 'command'],
        },
      },
      // Code Analysis Tools
      {
        name: 'analyze_code',
        description: 'Analyze code for performance, security, and best practices',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: {
              type: 'string',
              description: 'The project ID',
            },
            language: {
              type: 'string',
              description: 'Programming language (javascript, python, etc)',
            },
          },
          required: ['projectId', 'language'],
        },
      },
      // Project Inspection Tools
      {
        name: 'get_project_structure',
        description: 'Get a detailed structure of the project files and dependencies',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: {
              type: 'string',
              description: 'The project ID',
            },
          },
          required: ['projectId'],
        },
      },
      {
        name: 'get_project_stats',
        description: 'Get statistics about the project (lines of code, files, dependencies)',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: {
              type: 'string',
              description: 'The project ID',
            },
          },
          required: ['projectId'],
        },
      },
      // Search Tools
      {
        name: 'search_files',
        description: 'Search for files or content across the project',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: {
              type: 'string',
              description: 'The project ID',
            },
            query: {
              type: 'string',
              description: 'Search query (filename or content pattern)',
            },
          },
          required: ['projectId', 'query'],
        },
      },
      // Debugging Tools
      {
        name: 'run_tests',
        description: 'Run project tests and get results',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: {
              type: 'string',
              description: 'The project ID',
            },
            testPattern: {
              type: 'string',
              description: 'Optional pattern to match specific tests',
            },
          },
          required: ['projectId'],
        },
      },
      {
        name: 'get_build_logs',
        description: 'Get build logs and errors from recent builds',
        inputSchema: {
          type: 'object',
          properties: {
            projectId: {
              type: 'string',
              description: 'The project ID',
            },
          },
          required: ['projectId'],
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  switch (request.params.name) {
    case 'list_project_files': {
      const { projectId } = request.params.arguments as { projectId: string };
      const files = await storage.getFilesByProjectId(projectId);
      const fileSummaries = files.map(f => ({ id: f.id, path: f.path, size: f.size }));
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(fileSummaries, null, 2),
          },
        ],
      };
    }

    case 'read_file_content': {
      const { projectId, path } = request.params.arguments as { projectId: string; path: string };
      const file = await storage.getFileByPath(projectId, path);
      if (!file) {
        throw new Error(`File not found: ${path}`);
      }
      return {
        content: [
          {
            type: 'text',
            text: file.content || '',
          },
        ],
      };
    }

    case 'list_e2b_files': {
      const { projectId, directory = '/home/user' } = request.params.arguments as {
        projectId: string;
        directory?: string;
      };
      const result = await executeShellCommand(projectId, `find ${directory} -type f`);
      return {
        content: [
          {
            type: 'text',
            text: result.stdout,
          },
        ],
      };
    }

    case 'read_e2b_file': {
      const { projectId, filePath } = request.params.arguments as {
        projectId: string;
        filePath: string;
      };
      const content = await readFileFromSandbox(projectId, filePath);
      return {
        content: [
          {
            type: 'text',
            text: content,
          },
        ],
      };
    }

    default:
      throw new Error(`Unknown tool: ${request.params.name}`);
  }
});

async function runServer() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('MCP Server running on stdio');
}

runServer().catch(console.error);
