"""
Package management operations
"""
import subprocess
import json
import os
from ..utils.logger import log, write_log
from ..utils.version import is_minor_update

def get_outdated_packages(project_path, minor_only=False, workspace=None):
    """Get outdated packages from npm"""
    cmd = ['npm', 'outdated', '--json'] + ([f'--workspace={workspace}'] if workspace else [])
    result = subprocess.run(cmd, cwd=project_path, capture_output=True, text=True)
    if result.returncode != 0 and result.stderr and not result.stdout.strip():
        error_msg = f"Error running npm outdated: {result.stderr}"
        print(error_msg)
        write_log(f"ERROR: {error_msg}")
        return {}
    
    try:
        raw_packages = json.loads(result.stdout) if result.stdout.strip() else {}
        outdated_packages = {}
        for package, details in raw_packages.items():
            pkg_details = details[0] if isinstance(details, list) and details else details
            if isinstance(pkg_details, dict):
                outdated_packages[package] = pkg_details
        
        if minor_only:
            filtered = {}
            for package, details in outdated_packages.items():
                if is_minor_update(details.get("current", ""), details.get("latest", "")):
                    filtered[package] = details
            outdated_packages = filtered
            write_log(f"Filtered to {len(outdated_packages)} minor updates only")
        
        write_log(f"Found {len(outdated_packages)} outdated packages: {list(outdated_packages.keys())}")
        print_outdated_packages(outdated_packages)
    except Exception as e:
        error_msg = f"Error parsing npm outdated output: {e}"
        print(error_msg)
        write_log(f"ERROR: {error_msg}")
        return {}
    
    return outdated_packages

def print_outdated_packages(outdated_packages):
    """Print the outdated packages in a formatted table."""
    log("\nOutdated Packages:")
    log("{:<40} {:<10} {:<10} {:<10}".format("Package", "Current", "Wanted", "Latest"))
    log("-" * 70)
    for package, details in outdated_packages.items():
        current_version = details.get("current", "N/A")
        wanted_version = details.get("wanted", "N/A")
        latest_version = details.get("latest", "N/A")
        log("{:<40} {:<10} {:<10} {:<10}".format(package, current_version, wanted_version, latest_version))
    log("-" * 70)

def get_dependency_tree(project_path, workspace=None):
    """Fetch the dependency tree using npm ls."""
    try:
        cmd = ['npm', 'ls', '--json'] + ([f'--workspace={workspace}'] if workspace else [])
        result = subprocess.run(cmd, cwd=project_path, capture_output=True, text=True)
        sanitized_output = sanitize_json_output(result.stdout)
        dependency_tree = json.loads(sanitized_output)
    except Exception as e:
        error_msg = f"Error parsing npm ls output: {e}"
        print(error_msg)
        write_log(f"ERROR: {error_msg}")
        return {}
    
    return dependency_tree

def sanitize_json_output(output):
    """Sanitize JSON output to replace JavaScript-style values with Python-compatible values."""
    sanitized_output = output.replace("false", "false").replace("true", "true").replace("null", "null")
    return sanitized_output

def install_package(package, version, project_path, safe_mode, quiet_mode, workspace=None, package_dir=None):
    """Install a specific package version."""
    ws_args = [f"--workspace={workspace}"] if workspace else []
    try:
        log(f"Updating {package} from current to {version}{f' (workspace: {workspace})' if workspace else ''}...")
        
        # Install the package
        subprocess.run(["npm", "install", "--include=dev", f"{package}@{version}"] + ws_args, 
                      cwd=project_path, 
                      check=True,
                      capture_output=quiet_mode, 
                      text=True)
        
        if safe_mode:
            # Run tests after installation in safe mode
            log(f"🧪 Running tests after updating {package}...")
            try:
                package_json_path = os.path.join(package_dir or project_path, "package.json")
                if os.path.isfile(package_json_path):
                    with open(package_json_path, 'r') as f:
                        package_data = json.load(f)
                    
                    scripts = package_data.get('scripts', {})
                    
                    # Run test if available
                    if 'test' in scripts:
                        subprocess.run(["npm", "run", "test"] + ws_args, cwd=project_path, check=True,
                                     capture_output=quiet_mode, text=True)
                        log(f"✅ Tests passed for {package}")
                    
                    # Run build if available
                    if 'build' in scripts:
                        subprocess.run(["npm", "run", "build"] + ws_args, cwd=project_path, check=True,
                                     capture_output=quiet_mode, text=True)
                        log(f"✅ Build passed for {package}")

                    extra = os.getenv("PACKUPDATE_EXTRA_TEST_SCRIPTS", "")
                    for script in [s.strip() for s in extra.split(",") if s.strip()]:
                        if script in scripts:
                            subprocess.run(["npm", "run", script] + ws_args, cwd=project_path, check=True,
                                         capture_output=quiet_mode, text=True)
                            log(f"✅ {script} passed for {package}")
                        
            except subprocess.CalledProcessError as test_error:
                log(f"❌ Tests/build failed for {package}, reverting...")
                try:
                    subprocess.run(["npm", "install", "--include=dev"], cwd=project_path, check=True,
                                 capture_output=quiet_mode, text=True)
                except Exception:
                    pass
                raise Exception(f"Tests/build failed for {package}: {test_error}")
        
        return True
        
    except subprocess.CalledProcessError as e:
        error_msg = f"Error installing {package}@{version}: {e}"
        write_log(f"ERROR: {error_msg}")
        raise Exception(error_msg)
