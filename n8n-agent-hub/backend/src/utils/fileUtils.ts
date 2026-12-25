import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';

/**
 * Get the user's home directory in a cross-platform way
 */
export const getHomeDir = (): string => {
  return process.env.HOME || process.env.USERPROFILE || '/tmp';
};

/**
 * Get file stats with appropriate error handling
 */
export const getFileStats = (filePath: string): Promise<fs.Stats | null> => {
  return new Promise((resolve) => {
    fs.stat(filePath, (err, stats) => {
      if (err) {
        resolve(null);
      } else {
        resolve(stats);
      }
    });
  });
};

/**
 * List files in a directory
 */
export const listFilesInDirectory = async (
  directory: string,
  options: { 
    includeHidden?: boolean,
    recursive?: boolean,
    maxDepth?: number,
    filter?: (filename: string) => boolean
  } = {}
): Promise<string[]> => {
  const { 
    includeHidden = false, 
    recursive = false,
    maxDepth = 1,
    filter = () => true
  } = options;
  
  if (!fs.existsSync(directory)) {
    return [];
  }
  
  const files = await fs.promises.readdir(directory);
  let result: string[] = [];
  
  for (const file of files) {
    // Skip hidden files unless explicitly requested
    if (!includeHidden && file.startsWith('.')) {
      continue;
    }
    
    const fullPath = path.join(directory, file);
    const stats = await getFileStats(fullPath);
    
    if (!stats) continue;
    
    if (stats.isDirectory() && recursive && maxDepth > 0) {
      const subDirFiles = await listFilesInDirectory(fullPath, {
        includeHidden,
        recursive,
        maxDepth: maxDepth - 1,
        filter
      });
      
      result = result.concat(subDirFiles.map(f => path.join(file, f)));
    } else if (stats.isFile() && filter(file)) {
      result.push(file);
    }
  }
  
  return result;
};

/**
 * Get file extension safely (returns lowercase extension without the dot)
 */
export const getFileExtension = (filename: string): string => {
  const ext = path.extname(filename).toLowerCase();
  return ext.startsWith('.') ? ext.substring(1) : ext;
};

/**
 * Returns the file size in a human-readable format
 */
export const getHumanReadableSize = (bytes: number): string => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = bytes;
  let unitIndex = 0;
  
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex++;
  }
  
  return `${size.toFixed(1)} ${units[unitIndex]}`;
};

/**
 * Check if a file is a specific type based on extension
 */
export const isFileType = (filename: string, types: string[]): boolean => {
  const ext = getFileExtension(filename);
  return types.includes(ext);
};

/**
 * Create directory recursively
 */
export const createDirectory = async (dirPath: string): Promise<boolean> => {
  try {
    await fs.promises.mkdir(dirPath, { recursive: true });
    return true;
  } catch (error) {
    console.error(`Error creating directory ${dirPath}:`, error);
    return false;
  }
};

/**
 * Move a file, replacing any file at the target path.
 * Across filesystems the copy is completed beside the target before it takes
 * the target's name, so a failed copy loses neither file.
 */
export const moveFile = async (
  sourcePath: string,
  targetPath: string
): Promise<void> => {
  try {
    await fs.promises.rename(sourcePath, targetPath);
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
  }
  
  const partialPath = `${targetPath}.partial-${process.pid}`;
  try {
    const { atime, mtime } = await fs.promises.stat(sourcePath);
    await fs.promises.copyFile(sourcePath, partialPath);
    await fs.promises.utimes(partialPath, atime, mtime);
    await fs.promises.rename(partialPath, targetPath);
  } catch (error) {
    await fs.promises.rm(partialPath, { force: true });
    throw error;
  }
  await fs.promises.unlink(sourcePath);
};

/**
 * Run a program without a shell, so arguments are never interpreted
 */
export const executeCommand = (file: string, args: string[]): Promise<string> => {
  return new Promise((resolve, reject) => {
    execFile(file, args, (error, stdout, stderr) => {
      if (error) {
        reject(error);
      } else {
        resolve(stdout || stderr);
      }
    });
  });
};

/**
 * Check if GitHub CLI is available
 */
export const isGitHubCLIAvailable = async (): Promise<boolean> => {
  try {
    await executeCommand('gh', ['--version']);
    return true;
  } catch (error) {
    return false;
  }
};

/**
 * Check if a path is writable
 */
export const isPathWritable = async (dirPath: string): Promise<boolean> => {
  try {
    const testFile = path.join(dirPath, `.test-${Date.now()}`);
    await fs.promises.writeFile(testFile, 'test');
    await fs.promises.unlink(testFile);
    return true;
  } catch (error) {
    return false;
  }
}; 