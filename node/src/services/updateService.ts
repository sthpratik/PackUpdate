/**
 * Package update orchestration
 */
import { UpdateResult, PackageAttempt, ProjectTarget } from "../types";
import { log, writeLog } from "../utils/logger";
import { getOutdatedPackages, getDependencyTree, installPackage } from "./packageService";
import { resolveUpdateOrder } from "./dependencyService";
import { runTests } from "./testService";
import { getSafePackagesForUpdate } from "./reportService";

/**
 * Prioritize packages for safe-first updating
 * @param updateOrder Original update order
 * @param safePackages List of safe packages
 * @returns Reordered list with safe packages first
 */
const prioritizeSafePackages = (updateOrder: string[], safePackages: string[]): string[] => {
  const safeInOrder = updateOrder.filter(pkg => safePackages.includes(pkg));
  const riskyInOrder = updateOrder.filter(pkg => !safePackages.includes(pkg));
  
  log(`\n🔍 UPDATE PRIORITIZATION:`);
  log(`✅ Safe packages (no breaking changes): ${safeInOrder.length}`);
  log(`⚠️  Risky packages (potential breaking changes): ${riskyInOrder.length}`);
  
  return [...safeInOrder, ...riskyInOrder];
};

/**
 * Update packages in a single pass
 * @param projectPath Path to project
 * @param safeMode Whether to run tests after each update
 * @param minorOnly Whether to only update minor versions
 * @param quietMode Whether to suppress output
 * @returns Update results
 */
export const updatePackagesInPass = (
  projectPath: string, 
  safeMode: boolean, 
  minorOnly: boolean = false,
  quietMode: boolean = false,
  target?: ProjectTarget
): UpdateResult => {
  const effectiveTarget: ProjectTarget = target || {
    label: '.',
    path: projectPath,
    cwd: projectPath
  };
  const { cwd, workspace, path: packageDir, label: subproject } = effectiveTarget;

  const outdatedPackages = getOutdatedPackages(cwd, minorOnly, workspace);
  if (Object.keys(outdatedPackages).length === 0) {
    log(`No outdated packages found${subproject !== '.' ? ` in ${subproject}` : ''}.`);
    return { updated: [], failed: [], details: [] };
  }

  const dependencyTree = getDependencyTree(cwd, workspace);
  const originalOrder = resolveUpdateOrder(outdatedPackages, dependencyTree);
  
  // Get safe packages and prioritize them (pass outdated packages to avoid double call)
  const safePackages = getSafePackagesForUpdate(outdatedPackages, cwd);
  const updateOrder = prioritizeSafePackages(originalOrder, safePackages);
  
  log("\nFinal Update Order: " + updateOrder.join(", "));

  const updated: [string, string, string][] = [];
  const failed: string[] = [];
  const detailsList: PackageAttempt[] = [];

  for (const pkg of updateOrder) {
    const details = outdatedPackages[pkg];
    const { current, wanted, latest } = details;
    const originalVersion = current; // Store the actual original version
    const isSafe = safePackages.includes(pkg);
    const risk: 'safe' | 'risky' = isSafe ? 'safe' : 'risky';

    log(`\n${isSafe ? '✅' : '⚠️'} Updating ${pkg}${subproject !== '.' ? ` [${subproject}]` : ''} (${risk})...`);
    
    let finalVersion = originalVersion;
    let updateSuccessful = false;
    let lastError: string | undefined;

    if (safeMode) {
      // Try latest → wanted → current (with tests after each)
      
      // Try latest version first
      try {
        log(`  Trying latest version ${latest}...`);
        installPackage(pkg, latest, cwd, quietMode, workspace);
        runTests(cwd, quietMode, workspace, packageDir);
        finalVersion = latest;
        updateSuccessful = true;
        log(`  ✅ Latest version ${latest} works!`);
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        log(`  ❌ Latest version ${latest} failed: ${error}`);
        
        // Try wanted version
        if (wanted !== latest && wanted !== originalVersion) {
          try {
            log(`  Trying wanted version ${wanted}...`);
            installPackage(pkg, wanted, cwd, quietMode, workspace);
            runTests(cwd, quietMode, workspace, packageDir);
            finalVersion = wanted;
            updateSuccessful = true;
            log(`  ✅ Wanted version ${wanted} works!`);
          } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
            log(`  ❌ Wanted version ${wanted} failed: ${error}`);
          }
        }
        
        // Revert to original version if both failed
        if (!updateSuccessful) {
          try {
            log(`  Reverting to original version ${originalVersion}...`);
            installPackage(pkg, originalVersion, cwd, quietMode, workspace);
            runTests(cwd, quietMode, workspace, packageDir);
            finalVersion = originalVersion;
            log(`  ✅ Reverted to original version ${originalVersion}`);
          } catch (error) {
            const revertErr = error instanceof Error ? error.message : String(error);
            log(`  ❌ Even revert failed: ${error}`);
            failed.push(pkg);
            detailsList.push({
              name: pkg,
              current: originalVersion,
              wanted,
              latest,
              finalVersion: originalVersion,
              status: 'failed',
              risk,
              subproject,
              error: `${lastError || 'Update failed'}; revert failed: ${revertErr}`
            });
            writeLog(`FAILED: ${pkg} update failed completely`);
            continue;
          }
        }
      }
    } else {
      // Without safe mode, just try latest
      try {
        installPackage(pkg, latest, cwd, quietMode, workspace);
        finalVersion = latest;
        updateSuccessful = true;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        const errorMsg = `Failed to update ${pkg}: ${error}`;
        console.error(errorMsg);
        writeLog(`ERROR: ${errorMsg}`);
        failed.push(pkg);
        detailsList.push({
          name: pkg,
          current: originalVersion,
          wanted,
          latest,
          finalVersion: originalVersion,
          status: 'failed',
          risk,
          subproject,
          error: lastError
        });
        writeLog(`FAILED: ${pkg} update failed`);
        continue;
      }
    }

    // Only add to updated list if version actually changed
    if (updateSuccessful && finalVersion !== originalVersion) {
      updated.push([pkg, originalVersion, finalVersion]);
      detailsList.push({
        name: pkg,
        current: originalVersion,
        wanted,
        latest,
        finalVersion,
        status: 'updated',
        risk,
        subproject
      });
      writeLog(`SUCCESS: Updated ${pkg} from ${originalVersion} to ${finalVersion} (${risk})`);
      log(`${pkg} updated successfully from ${originalVersion} to ${finalVersion}.`);
    } else if (finalVersion === originalVersion) {
      detailsList.push({
        name: pkg,
        current: originalVersion,
        wanted,
        latest,
        finalVersion: originalVersion,
        status: 'reverted',
        risk,
        subproject,
        error: lastError
      });
      log(`${pkg} remains at original version ${originalVersion}.`);
      // Don't add to updated list if no change occurred
    }
  }

  return { updated, failed, details: detailsList };
};

/**
 * Print final summary of all update results
 * @param allResults Results from all passes
 * @param passes Number of passes executed
 */
export const printFinalSummary = (allResults: UpdateResult[], passes: number): void => {
  log("\nFinal Update Summary:");
  log(`${"Package".padEnd(40)} ${"Old Version".padEnd(10)} ${"New Version".padEnd(10)}`);
  log("-".repeat(60));

  allResults.forEach((result, passIndex) => {
    log(`\n=== Pass ${passIndex + 1} ===`);
    result.updated.forEach(([pkg, oldVersion, newVersion]) => {
      log(`${pkg.padEnd(40)} ${oldVersion.padEnd(10)} ${newVersion.padEnd(10)}`);
    });
  });

  const allFailed = allResults.flatMap((result) => result.failed);
  if (allFailed.length > 0) {
    log("\nPackages that failed to update:");
    allFailed.forEach((pkg) => log(`- ${pkg}`));
  }
};
